import { MetricsRepository } from '../repositories/metricsRepository.js';

const ROLLING_WINDOW_LIMIT = 20;
const SLIDING_WINDOW_MS = 60000; // 1 minute
const CIRCUIT_COOLDOWN_MS = 15000; // 15 seconds cooldown for testing convenience (normally 30s)
const PROBE_RATE = 0.2; // 20% of traffic allowed in HALF-OPEN state

export const MetricsService = {
  /**
   * Evaluates if a vendor is healthy, handles circuit breaker state transitions,
   * checks sliding-window rate limits, and secures a concurrency slot.
   * Runs synchronously/atomically with respect to local state checks.
   * 
   * @param {object} vendorConfig - Vendor definition
   * @param {string} capability - Capability name
   * @returns {Promise<{allowed: boolean, reason: string}>}
   */
  async checkEligibilityAndAcquire(vendorConfig, capability) {
    const { name, rateLimitPerMinute } = vendorConfig;
    const metrics = await MetricsRepository.getMetrics(name, capability);
    const now = Date.now();

    // 1. Process Circuit Breaker Cooldown / State Transition
    if (metrics.circuitState === 'OPEN') {
      const timeSpentOpen = now - metrics.lastStateChangeTime;
      if (timeSpentOpen >= CIRCUIT_COOLDOWN_MS) {
        // Cooldown passed, transition to HALF-OPEN
        metrics.circuitState = 'HALF-OPEN';
        metrics.lastStateChangeTime = now;
        metrics.consecutiveFailures = 0;
        await MetricsRepository.saveMetrics(name, capability, metrics);
        console.log(`Circuit Breaker for ${name} [${capability}] transitioned to HALF-OPEN`);
      } else {
        return {
          allowed: false,
          reason: `Circuit breaker is OPEN. Cooldown remaining: ${Math.round((CIRCUIT_COOLDOWN_MS - timeSpentOpen) / 1000)}s`
        };
      }
    }

    // If HALF-OPEN, probe traffic control (e.g. only allow a percentage of traffic)
    if (metrics.circuitState === 'HALF-OPEN') {
      // 20% chance of letting a request probe the vendor, or if there is no active concurrent probe
      const isProbe = Math.random() < PROBE_RATE || metrics.activeConcurrentRequests === 0;
      if (!isProbe) {
        return {
          allowed: false,
          reason: `Circuit breaker is HALF-OPEN. Request bypassed to let probe traffic settle.`
        };
      }
    }

    // 2. Sliding Window Rate Limit check
    metrics.requestTimestamps = metrics.requestTimestamps.filter(t => now - t < SLIDING_WINDOW_MS);
    const totalActiveUnits = metrics.requestTimestamps.length + metrics.activeConcurrentRequests;

    if (totalActiveUnits >= rateLimitPerMinute) {
      return {
        allowed: false,
        reason: `Rate limit breached. Sliding window requests: ${metrics.requestTimestamps.length}, active concurrency: ${metrics.activeConcurrentRequests} (Max: ${rateLimitPerMinute}/min)`
      };
    }

    // 3. Acquire lock (atomic increment)
    metrics.activeConcurrentRequests += 1;
    await MetricsRepository.saveMetrics(name, capability, metrics);

    return {
      allowed: true,
      reason: 'Eligible and lock acquired'
    };
  },

  /**
   * Releases the concurrency lock and records execution results, updating
   * sliding-window counters, rolling averages, and circuit breaker status.
   */
  async recordResult(vendorName, capability, isSuccess, latencyMs, errorMsg = '') {
    const metrics = await MetricsRepository.getMetrics(vendorName, capability);
    const now = Date.now();

    // Release concurrency lock
    metrics.activeConcurrentRequests = Math.max(0, metrics.activeConcurrentRequests - 1);
    
    // Add current timestamp for rate limit tracking
    metrics.requestTimestamps.push(now);

    // Update rolling performance counters
    metrics.totalRequests += 1;
    if (isSuccess) {
      metrics.successfulRequests += 1;
      metrics.consecutiveFailures = 0;
      metrics.rollingSuccesses.push(true);
      metrics.rollingLatencies.push(latencyMs);
    } else {
      metrics.failedRequests += 1;
      metrics.consecutiveFailures += 1;
      metrics.rollingSuccesses.push(false);
      // We can optionally store latency of failed requests if they returned with one
      if (latencyMs > 0) {
        metrics.rollingLatencies.push(latencyMs);
      }
    }

    // Keep rolling arrays capped
    if (metrics.rollingSuccesses.length > ROLLING_WINDOW_LIMIT) {
      metrics.rollingSuccesses.shift();
    }
    if (metrics.rollingLatencies.length > ROLLING_WINDOW_LIMIT) {
      metrics.rollingLatencies.shift();
    }

    // Calculate rolling success/error rates
    const windowCount = metrics.rollingSuccesses.length;
    const windowErrors = metrics.rollingSuccesses.filter(s => !s).length;
    const windowErrorRate = windowCount > 0 ? (windowErrors / windowCount) : 0;

    // 4. Evaluate Circuit Breaker State Machine transitions
    if (metrics.circuitState === 'CLOSED' || metrics.circuitState === 'HALF-OPEN') {
      const shouldTrip = 
        metrics.consecutiveFailures >= 3 || 
        (windowCount >= 5 && windowErrorRate > 0.5) ||
        (errorMsg && errorMsg.includes('Gateway Timeout')); // Instant trip on Gateway Timeout

      if (shouldTrip) {
        metrics.circuitState = 'OPEN';
        metrics.lastStateChangeTime = now;
        console.log(`Circuit Breaker for ${vendorName} [${capability}] TRIP to OPEN. Consecutive failures: ${metrics.consecutiveFailures}, window error rate: ${Math.round(windowErrorRate * 100)}%`);
      } else if (metrics.circuitState === 'HALF-OPEN' && isSuccess) {
        // Probe succeeded, close the circuit
        metrics.circuitState = 'CLOSED';
        metrics.lastStateChangeTime = now;
        metrics.consecutiveFailures = 0;
        console.log(`Circuit Breaker for ${vendorName} [${capability}] recovered and returned to CLOSED`);
      }
    }

    // Track availability status flag
    metrics.isAvailable = metrics.circuitState !== 'OPEN';
    metrics.lastRequestTime = now;

    await MetricsRepository.saveMetrics(vendorName, capability, metrics);
    return metrics;
  },

  /**
   * Helper to release lock without recording an execution (e.g. if we lock a vendor but then decide
   * not to call it due to router choosing another path before invocation, though rare in this model).
   */
  async releaseLockOnly(vendorName, capability) {
    const metrics = await MetricsRepository.getMetrics(vendorName, capability);
    metrics.activeConcurrentRequests = Math.max(0, metrics.activeConcurrentRequests - 1);
    await MetricsRepository.saveMetrics(vendorName, capability, metrics);
  },

  /**
   * Computes the rolling average latency.
   */
  getRollingAverageLatency(metrics) {
    const latencies = metrics.rollingLatencies || [];
    if (latencies.length === 0) return 0;
    const sum = latencies.reduce((acc, val) => acc + val, 0);
    return Math.round(sum / latencies.length);
  },

  /**
   * Computes the rolling error rate.
   */
  getRollingErrorRate(metrics) {
    const successes = metrics.rollingSuccesses || [];
    if (successes.length === 0) return 0;
    const errors = successes.filter(s => !s).length;
    return errors / successes.length;
  }
};
