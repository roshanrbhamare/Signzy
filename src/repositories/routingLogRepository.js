import { db } from './db.js';
import crypto from 'crypto';

export const RoutingLogRepository = {
  /**
   * Appends a routing log entry to the log database.
   */
  async createLog(logData) {
    const state = await db.get();
    
    const newLog = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      capability: logData.capability,
      clientPayload: logData.clientPayload,
      clientRequirements: logData.clientRequirements || {},
      strategyUsed: logData.strategyUsed,
      selectedVendor: logData.selectedVendor,
      attempts: logData.attempts || [],
      routingReason: logData.routingReason || '',
      finalStatus: logData.finalStatus || 'FAILED',
      totalCost: typeof logData.totalCost === 'number' ? logData.totalCost : 0,
      totalLatencyMs: typeof logData.totalLatencyMs === 'number' ? logData.totalLatencyMs : 0
    };

    state.routingLogs.push(newLog);
    // Keep a maximum of 1000 logs in the simple database file to prevent bloat
    if (state.routingLogs.length > 1000) {
      state.routingLogs.shift();
    }

    await db.commit();
    return newLog;
  },

  /**
   * Retrieves routing logs ordered by timestamp descending.
   */
  async findAll(limit = 100) {
    const state = await db.get();
    const sorted = [...state.routingLogs].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    return sorted.slice(0, limit);
  }
};
