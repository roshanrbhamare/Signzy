export const HealthController = {
  /**
   * Health check endpoint.
   * GET /health
   */
  async getHealth(req, res) {
    return res.status(200).json({
      status: 'UP',
      timestamp: new Date().toISOString(),
      service: 'Intelligent Vendor Routing Platform'
    });
  }
};
