import { RoutingEngine } from '../services/routingEngine.js';

export const RouteController = {
  /**
   * Core routing endpoint.
   * POST /route
   */
  async handleRoute(req, res) {
    try {
      const parsed = req.body;
      
      // Execute routing engine using pre-validated parameters
      const result = await RoutingEngine.route(
        parsed.capability,
        parsed.payload,
        parsed.requirements
      );

      return res.status(200).json(result);
    } catch (error) {
      // Expected router failures (e.g. 404 or 503)
      if (error.status) {
        return res.status(error.status).json({
          status: 'FAILED',
          message: error.message,
          routingReason: error.routingReason || 'Error occurred during routing.',
          attempts: error.attempts || []
        });
      }

      // Unexpected errors
      console.error('[ROUTE ERROR]', error);
      return res.status(500).json({
        status: 'ERROR',
        message: error.message || 'Internal server error occurred.'
      });
    }
  }
};
