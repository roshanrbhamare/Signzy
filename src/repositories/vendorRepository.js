import { db } from './db.js';

export const VendorRepository = {
  /**
   * Returns all capability routing rules.
   */
  async findAll() {
    const state = await db.get();
    return Object.values(state.vendors);
  },

  /**
   * Finds the routing rule configuration for a specific capability.
   */
  async findByCapability(capability) {
    if (!capability) return null;
    const state = await db.get();
    return state.vendors[capability.toUpperCase()] || null;
  },

  /**
   * Saves or replaces a capability configuration.
   */
  async save(capabilityRule) {
    if (!capabilityRule || !capabilityRule.capability) {
      throw new Error('Invalid capability rule: must include capability name');
    }
    const capKey = capabilityRule.capability.toUpperCase();
    const state = await db.get();

    // Map and validate configuration structure
    state.vendors[capKey] = {
      capability: capKey,
      strategy: capabilityRule.strategy.toLowerCase(),
      vendors: capabilityRule.vendors.map(v => ({
        name: v.name,
        weight: typeof v.weight === 'number' ? v.weight : 0,
        costPerRequest: typeof v.costPerRequest === 'number' ? v.costPerRequest : 0,
        timeoutMs: typeof v.timeoutMs === 'number' ? v.timeoutMs : 2000,
        rateLimitPerMinute: typeof v.rateLimitPerMinute === 'number' ? v.rateLimitPerMinute : 60,
        priority: typeof v.priority === 'number' ? v.priority : 1,
        supportedFeatures: Array.isArray(v.supportedFeatures) ? v.supportedFeatures : [],
        isActive: v.isActive !== false // defaults to true
      }))
    };

    await db.commit();
    return state.vendors[capKey];
  },

  /**
   * Updates administrative fields of a specific vendor under a capability.
   */
  async updateVendorStatus(capability, vendorName, { isActive }) {
    const capKey = capability.toUpperCase();
    const state = await db.get();
    const capRule = state.vendors[capKey];

    if (!capRule) {
      throw new Error(`Capability ${capability} not found`);
    }

    const vendor = capRule.vendors.find(v => v.name.toLowerCase() === vendorName.toLowerCase());
    if (!vendor) {
      throw new Error(`Vendor ${vendorName} not found under capability ${capability}`);
    }

    if (isActive !== undefined) {
      vendor.isActive = !!isActive;
    }

    await db.commit();
    return vendor;
  }
};
