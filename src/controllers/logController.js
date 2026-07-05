import { RoutingLogRepository } from '../repositories/routingLogRepository.js';

export const LogController = {
  /**
   * Retrieves routing audit logs.
   * GET /routing-logs
   */
  async getLogs(req, res) {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit, 10) : 100;
      const logs = await RoutingLogRepository.findAll(limit);
      return res.status(200).json(logs);
    } catch (error) {
      return res.status(500).json({
        status: 'ERROR',
        message: error.message
      });
    }
  }
};
