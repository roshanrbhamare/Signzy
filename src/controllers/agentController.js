import { AgentService } from '../services/agentService.js';
import { VendorRepository } from '../repositories/vendorRepository.js';

export const AgentController = {
  /**
   * Translates plain English into a structured configuration and registers it.
   * POST /api/agent/config
   */
  async generateConfig(req, res) {
    try {
      const { prompt } = req.body;
      if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({
          status: 'ERROR',
          message: "Request must include a string 'prompt' in the request body."
        });
      }

      // Generate configuration using the agent
      const result = await AgentService.generateConfiguration(prompt);
      
      // Automatically commit the configuration directly to the database
      const savedConfig = await VendorRepository.save(result.configuration);

      return res.status(200).json({
        status: 'SUCCESS',
        agentType: result.agentType,
        message: 'Successfully parsed natural language and updated routing configurations.',
        appliedConfig: savedConfig
      });
    } catch (error) {
      console.error('[AGENT CONFIG ERROR]', error);
      return res.status(500).json({
        status: 'ERROR',
        message: error.message || 'An error occurred during agent execution.'
      });
    }
  },

  /**
   * Runs the LangGraph diagnostics cycle and returns health report.
   * GET /api/agent/insights
   */
  async generateInsights(req, res) {
    try {
      const result = await AgentService.generateHealthInsights();
      return res.status(200).json(result);
    } catch (error) {
      console.error('[AGENT INSIGHTS ERROR]', error);
      return res.status(500).json({
        status: 'ERROR',
        message: error.message || 'An error occurred during log insights diagnostic execution.'
      });
    }
  }
};
