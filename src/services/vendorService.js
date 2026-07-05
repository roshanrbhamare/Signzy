/**
 * Simulates third-party vendor API execution.
 * Integrates controllable simulation flags in the payload to test failover paths.
 */
export const VendorService = {
  /**
   * Mock-executes a call to a third-party vendor.
   * @param {object} vendorConfig - Config for this vendor.
   * @param {object} payload - Request payload (containing business data or mock commands).
   * @param {string} capability - Capability type (e.g. "PAN_VERIFICATION").
   */
  async simulateCall(vendorConfig, payload = {}, capability) {
    const { name, timeoutMs, costPerRequest } = vendorConfig;

    // Determine latency
    let latencyMs = 0;
    if (typeof payload.mockDelayMs === 'number' && payload.mockVendorTrigger === name) {
      latencyMs = payload.mockDelayMs;
    } else if (typeof payload.mockDelayMs === 'number' && !payload.mockVendorTrigger) {
      // Apply to all
      latencyMs = payload.mockDelayMs;
    } else {
      // Default base latencies for mock vendors
      const baseLatencies = {
        'VendorA': 300,
        'VendorB': 800,
        'VendorC': 150
      };
      const base = baseLatencies[name] || 400;
      // Add random jitter +/- 50ms
      latencyMs = Math.round(base + (Math.random() * 100 - 50));
    }

    // Determine success or failure
    let shouldFail = false;
    let failReason = 'Network Error';
    let isRateLimit = false;

    if (payload.mockFail === true && (payload.mockVendorTrigger === name || !payload.mockVendorTrigger)) {
      shouldFail = true;
    }
    if (payload.mockRateLimit === true && (payload.mockVendorTrigger === name || !payload.mockVendorTrigger)) {
      shouldFail = true;
      isRateLimit = true;
      failReason = 'Rate Limit Exceeded (HTTP 429)';
    }

    // Delay simulated execution
    await new Promise(resolve => setTimeout(resolve, latencyMs));

    // Handle Timeout breach
    if (latencyMs > timeoutMs) {
      throw {
        message: `Gateway Timeout: ${name} failed to respond within ${timeoutMs}ms`,
        status: 504,
        latencyMs,
        cost: 0
      };
    }

    // Handle Mock failure
    if (shouldFail) {
      throw {
        message: failReason,
        status: isRateLimit ? 429 : 500,
        latencyMs,
        cost: 0
      };
    }

    // Generate response content depending on the capability
    let vendorResponse = {};
    if (capability === 'PAN_VERIFICATION') {
      const pan = payload.pan || 'UNKNOWN';
      vendorResponse = {
        panStatus: pan.length === 10 ? 'VALID' : 'INVALID',
        nameMatch: payload.name ? true : false,
        verifiedBy: name,
        verificationTimestamp: new Date().toISOString()
      };
    } else if (capability === 'OCR') {
      vendorResponse = {
        documentType: 'ID_CARD',
        fieldsExtracted: {
          name: payload.name || 'John Doe',
          documentNumber: '1234567890'
        },
        confidence: 0.98,
        processedBy: name
      };
    } else {
      // Generic fallback response
      vendorResponse = {
        success: true,
        message: `Processed successfully by ${name}`,
        inputPayloadReceived: payload
      };
    }

    return {
      status: 'SUCCESS',
      vendorUsed: name,
      latencyMs,
      cost: costPerRequest,
      response: vendorResponse
    };
  }
};
