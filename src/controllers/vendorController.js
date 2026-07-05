import { VendorRepository } from '../repositories/vendorRepository.js';
import { MetricsRepository } from '../repositories/metricsRepository.js';

export const VendorController = {
  /**
   * Registers a brand-new capability routing configuration.
   * POST /vendors
   */
  async createCapability(req, res) {
    try {
      const parsed = req.body;
      const capKey = parsed.capability.toUpperCase();
      
      const existing = await VendorRepository.findByCapability(capKey);
      if (existing) {
        return res.status(400).json({
          status: 'ERROR',
          message: `Capability '${parsed.capability}' already exists. Use PUT /vendors/${parsed.capability} to update it.`
        });
      }

      const result = await VendorRepository.save(parsed);
      return res.status(201).json(result);
    } catch (error) {
      return res.status(500).json({ status: 'ERROR', message: error.message });
    }
  },

  /**
   * Replaces or structurally updates an existing capability configuration.
   * PUT /vendors/:capability
   */
  async updateCapability(req, res) {
    try {
      const capabilityParam = req.params.capability;
      const parsed = req.body;

      if (parsed.capability.toUpperCase() !== capabilityParam.toUpperCase()) {
        return res.status(400).json({
          status: 'ERROR',
          message: `Capability in payload ('${parsed.capability}') does not match the URL parameter ('${capabilityParam}')`
        });
      }

      const existing = await VendorRepository.findByCapability(capabilityParam);
      if (!existing) {
        return res.status(404).json({
          status: 'ERROR',
          message: `Capability '${capabilityParam}' not found. Use POST /vendors to create it.`
        });
      }

      const result = await VendorRepository.save(parsed);
      return res.status(200).json(result);
    } catch (error) {
      return res.status(500).json({ status: 'ERROR', message: error.message });
    }
  },

  /**
   * Updates administrative status of a specific vendor under a capability (e.g. enable/disable, manual override of circuit breaker).
   * PATCH /vendors/:capability/status
   */
  async updateVendorStatus(req, res) {
    try {
      const capabilityParam = req.params.capability;
      const parsed = req.body;

      const existing = await VendorRepository.findByCapability(capabilityParam);
      if (!existing) {
        return res.status(404).json({
          status: 'ERROR',
          message: `Capability '${capabilityParam}' not found.`
        });
      }

      // Update basic config properties
      const updatedVendor = await VendorRepository.updateVendorStatus(capabilityParam, parsed.vendorName, {
        isActive: parsed.isActive
      });

      // Update circuit breaker status if requested as an override
      if (parsed.forceCircuitState) {
        const metrics = await MetricsRepository.getMetrics(parsed.vendorName, capabilityParam);
        metrics.circuitState = parsed.forceCircuitState;
        metrics.isAvailable = parsed.forceCircuitState !== 'OPEN';
        metrics.lastStateChangeTime = Date.now();
        if (parsed.forceCircuitState === 'CLOSED') {
          metrics.consecutiveFailures = 0;
        }
        await MetricsRepository.saveMetrics(parsed.vendorName, capabilityParam, metrics);
      }

      return res.status(200).json({
        status: 'SUCCESS',
        message: `Vendor '${parsed.vendorName}' under capability '${capabilityParam}' updated successfully.`,
        vendor: updatedVendor
      });
    } catch (error) {
      return res.status(500).json({ status: 'ERROR', message: error.message });
    }
  },

  /**
   * Retrieves all registered configurations.
   * GET /vendors
   */
  async getConfigurations(req, res) {
    try {
      const configs = await VendorRepository.findAll();
      return res.status(200).json(configs);
    } catch (error) {
      return res.status(500).json({ status: 'ERROR', message: error.message });
    }
  }
};
