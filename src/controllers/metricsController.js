import { MetricsRepository } from '../repositories/metricsRepository.js';
import { MetricsService } from '../services/metricsService.js';

export const MetricsController = {
  /**
   * Retrieves aggregated vendor metrics.
   * GET /vendor-metrics
   */
  async getMetrics(req, res) {
    try {
      const allRawMetrics = await MetricsRepository.getAllMetrics();
      
      const processedMetrics = allRawMetrics.map(metrics => {
        const avgLatency = MetricsService.getRollingAverageLatency(metrics);
        const errorRate = MetricsService.getRollingErrorRate(metrics);
        const successRate = 1 - errorRate;

        // Calculate rate limit utilization
        const now = Date.now();
        const activeRequestsLastMin = metrics.requestTimestamps.filter(t => now - t < 60000).length;

        return {
          vendorName: metrics.vendorName,
          capability: metrics.capability,
          totalRequests: metrics.totalRequests,
          successfulRequests: metrics.successfulRequests,
          failedRequests: metrics.failedRequests,
          activeConcurrentRequests: metrics.activeConcurrentRequests,
          slidingWindowRequestCount: activeRequestsLastMin,
          rollingAverageLatencyMs: avgLatency,
          rollingSuccessRate: Math.round(successRate * 100) / 100,
          rollingErrorRate: Math.round(errorRate * 100) / 100,
          circuitState: metrics.circuitState,
          isAvailable: metrics.isAvailable,
          lastRequestTime: metrics.lastRequestTime ? new Date(metrics.lastRequestTime).toISOString() : null
        };
      });

      return res.status(200).json(processedMetrics);
    } catch (error) {
      return res.status(500).json({
        status: 'ERROR',
        message: error.message
      });
    }
  }
};
