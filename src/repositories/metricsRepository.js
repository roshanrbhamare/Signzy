import { db } from './db.js';

export const MetricsRepository = {
  /**
   * Generates a composite key for looking up metrics in the store.
   */
  _getKey(vendorName, capability) {
    return `${vendorName.toUpperCase()}_${capability.toUpperCase()}`;
  },

  /**
   * Returns a copy of the metrics for a specific vendor + capability.
   * If they do not exist, it creates and initializes them.
   */
  async getMetrics(vendorName, capability) {
    const key = this._getKey(vendorName, capability);
    const state = await db.get();

    if (!state.metrics[key]) {
      state.metrics[key] = {
        vendorName,
        capability: capability.toUpperCase(),
        totalRequests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        rollingLatencies: [],
        rollingSuccesses: [],
        requestTimestamps: [],
        activeConcurrentRequests: 0,
        circuitState: 'CLOSED',
        consecutiveFailures: 0,
        lastStateChangeTime: Date.now()
      };
      // Asynchronously commit initialization to db.json
      db.commit();
    }

    return state.metrics[key];
  },

  /**
   * Saves/Updates the metrics.
   */
  async saveMetrics(vendorName, capability, newMetrics) {
    const key = this._getKey(vendorName, capability);
    const state = await db.get();
    state.metrics[key] = { ...newMetrics };
    await db.commit();
    return state.metrics[key];
  },

  /**
   * Returns metrics for all tracked vendors.
   */
  async getAllMetrics() {
    const state = await db.get();
    return Object.values(state.metrics);
  }
};
