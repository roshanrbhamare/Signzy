import { VendorRepository } from '../repositories/vendorRepository.js';
import { MetricsRepository } from '../repositories/metricsRepository.js';
import { RoutingLogRepository } from '../repositories/routingLogRepository.js';
import { MetricsService } from './metricsService.js';
import { VendorService } from './vendorService.js';

export const RoutingEngine = {
  /**
   * Main routing entry point.
   * Resolves the strategy, selects candidates, runs the failover execution loop,
   * handles emergency fallback, and archives the decision logs.
   * 
   * @param {string} capability - Capability name (e.g. "PAN_VERIFICATION")
   * @param {object} payload - Client request body
   * @param {object} requirements - Client constraints (maxLatencyMs, preferLowCost, requiredFeatures)
   */
  async route(capability, payload = {}, requirements = {}) {
    const startTime = Date.now();
    const capKey = capability.toUpperCase();
    
    // 1. Retrieve the capability routing configuration
    const config = await VendorRepository.findByCapability(capKey);
    if (!config || !config.vendors || config.vendors.length === 0) {
      throw {
        status: 404,
        message: `Capability '${capability}' is not configured or has no vendors registered.`
      };
    }

    const { strategy, vendors } = config;
    const requiredFeatures = requirements.requiredFeatures || [];
    
    // Filter out inactive vendors and check capability sub-features
    let candidateVendors = vendors.filter(v => {
      if (!v.isActive) return false;
      
      // Feature checks: vendor must support all required features
      if (requiredFeatures.length > 0) {
        const supportsAll = requiredFeatures.every(f => v.supportedFeatures.includes(f));
        if (!supportsAll) return false;
      }
      return true;
    });

    const attempts = [];
    let selectedVendorName = null;
    let successResult = null;
    let routingReason = '';
    let isEmergencyBypassUsed = false;

    // Helper to evaluate transient health metrics for a candidate vendor
    const evaluateMetricsConstraints = async (vendor) => {
      const metrics = await MetricsRepository.getMetrics(vendor.name, capKey);
      
      // Check circuit breaker status
      if (metrics.circuitState === 'OPEN') {
        return { ok: false, reason: `Circuit breaker is OPEN (failures: ${metrics.consecutiveFailures})` };
      }

      // Check rolling error rate (> 50% on at least 5 requests)
      const errorRate = MetricsService.getRollingErrorRate(metrics);
      if (metrics.rollingSuccesses.length >= 5 && errorRate > 0.5) {
        return { ok: false, reason: `High rolling error rate: ${Math.round(errorRate * 100)}%` };
      }

      // Check rolling latency threshold against client's maxLatencyMs
      if (requirements.maxLatencyMs) {
        const avgLatency = MetricsService.getRollingAverageLatency(metrics);
        if (avgLatency > requirements.maxLatencyMs) {
          return { ok: false, reason: `Rolling average latency (${avgLatency}ms) exceeds requested max ${requirements.maxLatencyMs}ms` };
        }
      }

      return { ok: true };
    };

    // 2. Sort candidate vendors based on the selected routing strategy
    const sortCandidatesByStrategy = async (vendorsList) => {
      // Create copies with hydrated average latency / cost to sort
      const hydrated = await Promise.all(
        vendorsList.map(async (v) => {
          const metrics = await MetricsRepository.getMetrics(v.name, capKey);
          const avgLatency = MetricsService.getRollingAverageLatency(metrics);
          return {
            ...v,
            avgLatency,
            errorRate: MetricsService.getRollingErrorRate(metrics)
          };
        })
      );

      if (strategy === 'priority') {
        // Priority based: lower priority number = higher precedence
        return hydrated.sort((a, b) => a.priority - b.priority);
      } else if (strategy === 'weighted') {
        // Weighted Routing
        // 1. Choose primary vendor using relative weights
        const totalWeight = hydrated.reduce((acc, v) => acc + v.weight, 0);
        if (totalWeight <= 0) {
          // Fallback to priority if weights are zeroed
          return hydrated.sort((a, b) => a.priority - b.priority);
        }

        const sorted = [];
        let remaining = [...hydrated];

        // Draw primary vendor
        let rand = Math.random() * totalWeight;
        let cumulativeWeight = 0;
        let primaryIndex = 0;

        for (let i = 0; i < remaining.length; i++) {
          cumulativeWeight += remaining[i].weight;
          if (rand <= cumulativeWeight) {
            primaryIndex = i;
            break;
          }
        }

        const primary = remaining[primaryIndex];
        sorted.push(primary);
        remaining.splice(primaryIndex, 1);

        // Sort remainder by weight descending for fallback sequence
        remaining.sort((a, b) => b.weight - a.weight);
        return sorted.concat(remaining);

      } else if (strategy === 'lowest_cost' || requirements.preferLowCost) {
        // Lowest Cost Strategy: Sort by cost per request ascending
        return hydrated.sort((a, b) => a.costPerRequest - b.costPerRequest);
      } else if (strategy === 'failover' || strategy === 'health_based') {
        // Health/Failover Strategy: Optimize by health status and performance
        // CLOSED circuit breakers first, then lowest average latency, then lowest error rate
        return hydrated.sort((a, b) => {
          // We can check their raw metrics
          const aOpen = a.avgLatency > (requirements.maxLatencyMs || 5000) || a.errorRate > 0.3;
          const bOpen = b.avgLatency > (requirements.maxLatencyMs || 5000) || b.errorRate > 0.3;
          if (aOpen && !bOpen) return 1;
          if (!aOpen && bOpen) return -1;
          return a.avgLatency - b.avgLatency;
        });
      } else {
        // Default to priority
        return hydrated.sort((a, b) => a.priority - b.priority);
      }
    };

    // 3. Execution Loop: Cascading Failover
    if (candidateVendors.length > 0) {
      const sortedCandidates = await sortCandidatesByStrategy(candidateVendors);
      const skippedReasons = [];

      for (const vendor of sortedCandidates) {
        // Verify transient health / latency constraints first
        const metricsCheck = await evaluateMetricsConstraints(vendor);
        if (!metricsCheck.ok) {
          skippedReasons.push(`${vendor.name} skipped: ${metricsCheck.reason}`);
          continue;
        }

        // Try to acquire rate-limit & concurrency lock
        const lockCheck = await MetricsService.checkEligibilityAndAcquire(vendor, capKey);
        if (!lockCheck.allowed) {
          skippedReasons.push(`${vendor.name} skipped: ${lockCheck.reason}`);
          continue;
        }

        // Execute mock call
        const attemptStartTime = Date.now();
        try {
          const result = await VendorService.simulateCall(vendor, payload, capKey);
          const latencyMs = Date.now() - attemptStartTime;

          // Success: Record metrics and break loop
          await MetricsService.recordResult(vendor.name, capKey, true, latencyMs);
          
          attempts.push({
            vendorName: vendor.name,
            success: true,
            latencyMs,
            cost: vendor.costPerRequest
          });

          selectedVendorName = vendor.name;
          successResult = result;
          
          // Formulate routing reason
          if (skippedReasons.length > 0) {
            routingReason = `${vendor.name} selected. Fallback occurred because: ${skippedReasons.join('; ')}`;
          } else {
            routingReason = `${vendor.name} selected as primary vendor based on '${strategy}' strategy.`;
          }
          break;
        } catch (error) {
          const latencyMs = Date.now() - attemptStartTime;
          // Record failure in metrics engine (triggers circuit breaker trip if consecutive failures reach 3)
          await MetricsService.recordResult(vendor.name, capKey, false, latencyMs, error.message);

          attempts.push({
            vendorName: vendor.name,
            success: false,
            latencyMs,
            cost: 0,
            error: error.message
          });

          skippedReasons.push(`${vendor.name} failed during call: ${error.message}`);
        }
      }
    }

    // 4. Emergency Bypass Mode (Degraded Graceful Failure Strategy)
    if (!successResult) {
      isEmergencyBypassUsed = true;
      // Fetch all registered active vendors for this capability (even if they were previously filtered out due to errors/latency/circuit breaker)
      const emergencyCandidates = vendors.filter(v => v.isActive);

      if (emergencyCandidates.length > 0) {
        // Calculate historical availability to sort: successfulRequests / totalRequests
        const hydratedEmergency = await Promise.all(
          emergencyCandidates.map(async (v) => {
            const metrics = await MetricsRepository.getMetrics(v.name, capKey);
            const total = metrics.totalRequests || 0;
            const success = metrics.successfulRequests || 0;
            const availability = total > 0 ? (success / total) : 1.0;
            return { ...v, availability };
          })
        );

        // Sort by availability descending, then priority ascending
        hydratedEmergency.sort((a, b) => {
          if (b.availability !== a.availability) {
            return b.availability - a.availability;
          }
          return a.priority - b.priority;
        });

        console.warn(`[ROUTER] entering Emergency Bypass Mode for ${capKey}. Trying candidates...`);

        for (const vendor of hydratedEmergency) {
          // Acquire concurrency lock anyway, but let it proceed even if rate limit checks warn
          // We increment concurrent requests to track it
          const metrics = await MetricsRepository.getMetrics(vendor.name, capKey);
          metrics.activeConcurrentRequests += 1;
          await MetricsRepository.saveMetrics(vendor.name, capKey, metrics);

          const attemptStartTime = Date.now();
          try {
            // Bypass checks! Execute call directly.
            const result = await VendorService.simulateCall(vendor, payload, capKey);
            const latencyMs = Date.now() - attemptStartTime;

            await MetricsService.recordResult(vendor.name, capKey, true, latencyMs);
            attempts.push({
              vendorName: vendor.name,
              success: true,
              latencyMs,
              cost: vendor.costPerRequest,
              emergencyBypass: true
            });

            selectedVendorName = vendor.name;
            successResult = result;
            routingReason = `Emergency Bypass Mode activated: ${vendor.name} selected as last resort. All standard vendors breached metric limits or failed.`;
            break;
          } catch (error) {
            const latencyMs = Date.now() - attemptStartTime;
            await MetricsService.recordResult(vendor.name, capKey, false, latencyMs, error.message);
            attempts.push({
              vendorName: vendor.name,
              success: false,
              latencyMs,
              cost: 0,
              error: `Emergency Attempt Failed: ${error.message}`
            });
          }
        }
      }
    }

    const totalLatency = Date.now() - startTime;
    const finalStatus = successResult ? 'SUCCESS' : 'FAILED';
    const totalCost = attempts.reduce((acc, att) => acc + (att.success ? att.cost : 0), 0);

    // 5. Audit Logging
    const logData = {
      capability: capKey,
      clientPayload: payload,
      clientRequirements: requirements,
      strategyUsed: strategy,
      selectedVendor: selectedVendorName || 'NONE',
      attempts,
      routingReason: routingReason || `Failed to route capability ${capKey}. Tried all vendors.`,
      finalStatus,
      totalCost,
      totalLatencyMs: totalLatency
    };
    
    await RoutingLogRepository.createLog(logData);

    // 6. Return response
    if (successResult) {
      return {
        status: 'SUCCESS',
        vendorUsed: selectedVendorName,
        routingReason,
        latencyMs: successResult.latencyMs,
        cost: successResult.cost,
        response: successResult.response
      };
    } else {
      throw {
        status: 503,
        message: `Routing Failure: All vendor options for capability '${capability}' failed.`,
        routingReason: routingReason || `Failed to route capability ${capKey}. Tried all vendors.`,
        attempts
      };
    }
  }
};
