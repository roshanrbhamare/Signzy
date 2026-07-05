import { spawn } from 'child_process';
import { db } from '../src/repositories/db.js';

const TEST_PORT = 3001;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

// Helper to delay execution
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function runTests() {
  console.log('==================================================');
  console.log('  INTEGRATION TEST SUITE: VENDOR ROUTING PLATFORM');
  console.log('==================================================');

  // Reset database state before starting test suite
  await db.reset();
  console.log('[TEST SETUP] Database state reset to default seeds.');

  // Spawn the server process
  console.log('[TEST SETUP] Spawning Express server on port', TEST_PORT);
  const server = spawn(process.execPath, ['src/app.js'], {
    env: { ...process.env, PORT: TEST_PORT.toString() },
    shell: false
  });

  server.on('error', (err) => {
    console.log('[SERVER SPAWN ERROR]', err);
  });

  server.on('exit', (code, signal) => {
    console.log(`[SERVER PROCESS EXITED] code: ${code}, signal: ${signal}`);
  });

  // Pipe server logs to console to watch boot process
  server.stdout.on('data', (data) => {
    console.log(`[SERVER] ${data.toString().trim()}`);
  });

  server.stderr.on('data', (data) => {
    console.error(`[SERVER ERROR] ${data.toString().trim()}`);
  });

  // Wait for server to boot up (increased to 3 seconds for slower Windows environments)
  await sleep(3000);

  let passed = 0;
  let failed = 0;

  const assert = (condition, message) => {
    if (condition) {
      console.log(`  ✅ [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  ❌ [FAIL] ${message}`);
      failed++;
    }
  };

  try {
    // ----------------------------------------------------
    // TEST 1: Health Heartbeat Check
    // ----------------------------------------------------
    console.log('\n--- Test 1: GET /health ---');
    const healthRes = await fetch(`${BASE_URL}/health`);
    const healthData = await healthRes.json();
    assert(healthRes.status === 200, 'Health response status is 200');
    assert(healthData.status === 'UP', 'Health status value is UP');

    // ----------------------------------------------------
    // TEST 2: Retrieve Initial Vendor Configurations
    // ----------------------------------------------------
    console.log('\n--- Test 2: GET /vendors ---');
    const vendorsRes = await fetch(`${BASE_URL}/vendors`);
    const vendorsData = await vendorsRes.json();
    assert(vendorsRes.status === 200, 'Retrieve configurations status is 200');
    assert(vendorsData.length > 0, 'Configurations array is not empty');
    assert(vendorsData[0].capability === 'PAN_VERIFICATION', 'First config capability is PAN_VERIFICATION');

    // ----------------------------------------------------
    // TEST 3: Normal Priority/Weighted Routing
    // ----------------------------------------------------
    console.log('\n--- Test 3: POST /route (Normal Execution) ---');
    const routeRes = await fetch(`${BASE_URL}/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capability: 'PAN_VERIFICATION',
        payload: { pan: 'ABCDE1234F', name: 'Rahul Sharma' },
        requirements: { maxLatencyMs: 2000 }
      })
    });
    const routeData = await routeRes.json();
    assert(routeRes.status === 200, 'Route request returns 200');
    assert(routeData.status === 'SUCCESS', 'Response status is SUCCESS');
    assert(routeData.vendorUsed === 'VendorA' || routeData.vendorUsed === 'VendorB', `Routed successfully to: ${routeData.vendorUsed}`);
    assert(routeData.response.panStatus === 'VALID', 'Standardized payload validated correctly');

    // ----------------------------------------------------
    // TEST 4: Timeout & Failover cascading
    // ----------------------------------------------------
    console.log('\n--- Test 4: Dynamic Cascading Failover on Timeout ---');
    // Force VendorA to delay 2500ms (exceeding its 2000ms limit, prompting failover to VendorB)
    // We set mockVendorTrigger to VendorA to isolate failure
    const failoverRes = await fetch(`${BASE_URL}/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capability: 'PAN_VERIFICATION',
        payload: { 
          pan: 'ABCDE1234F', 
          name: 'Rahul Sharma',
          mockDelayMs: 2500,
          mockVendorTrigger: 'VendorA'
        },
        requirements: { maxLatencyMs: 4000 }
      })
    });
    const failoverData = await failoverRes.json();
    assert(failoverRes.status === 200, 'Failover request resolves with 200');
    assert(failoverData.status === 'SUCCESS', 'Failover response status is SUCCESS');
    assert(failoverData.vendorUsed === 'VendorB', 'Successfully failed over to VendorB because VendorA timed out');
    assert(failoverData.routingReason.includes('VendorB selected'), 'Reason indicates failover path');

    // ----------------------------------------------------
    // TEST 5: Circuit Breaker State Machine Tripping
    // ----------------------------------------------------
    console.log('\n--- Test 5: Circuit Breaker Tripping (CLOSED -> OPEN) ---');
    // Change strategy to priority to ensure VendorA (priority 1) is always primary candidate
    await fetch(`${BASE_URL}/vendors/PAN_VERIFICATION`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capability: 'PAN_VERIFICATION',
        strategy: 'priority',
        vendors: [
          { name: 'VendorA', weight: 70, costPerRequest: 1.5, timeoutMs: 2000, rateLimitPerMinute: 100, priority: 1, supportedFeatures: ['name_match', 'aadhaar_mask'] },
          { name: 'VendorB', weight: 30, costPerRequest: 1.2, timeoutMs: 3000, rateLimitPerMinute: 50, priority: 2, supportedFeatures: ['name_match'] },
          { name: 'VendorC', weight: 0, costPerRequest: 2.0, timeoutMs: 1500, rateLimitPerMinute: 200, priority: 3, supportedFeatures: ['name_match', 'aadhaar_mask', 'realtime_ocr'] }
        ]
      })
    });

    // Trigger 3 consecutive failures to VendorA (which was active and primary)
    for (let i = 0; i < 3; i++) {
      await fetch(`${BASE_URL}/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          capability: 'PAN_VERIFICATION',
          payload: { mockFail: true, mockVendorTrigger: 'VendorA' }
        })
      });
    }

    // Check vendor metrics to confirm circuit state
    const metricsRes = await fetch(`${BASE_URL}/vendor-metrics`);
    const metricsData = await metricsRes.json();
    const vendorAMetrics = metricsData.find(m => m.vendorName === 'VendorA');
    assert(vendorAMetrics.circuitState === 'OPEN', 'VendorA circuit breaker state is OPEN');
    assert(vendorAMetrics.isAvailable === false, 'VendorA is marked unavailable');

    // Call route again - VendorA should be skipped AUTOMATICALLY without even invoking it
    const circuitOpenRes = await fetch(`${BASE_URL}/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capability: 'PAN_VERIFICATION',
        payload: { pan: 'ABCDE1234F', name: 'Rahul Sharma' }
      })
    });
    const circuitOpenData = await circuitOpenRes.json();
    assert(circuitOpenRes.status === 200, 'Route request succeeds even with VendorA offline');
    assert(circuitOpenData.vendorUsed === 'VendorB', 'Traffic bypasses VendorA and routes to VendorB');
    assert(circuitOpenData.routingReason.includes('VendorA skipped'), 'Bypass reason documented in logs');

    // ----------------------------------------------------
    // TEST 6: Emergency Bypass Mode
    // ----------------------------------------------------
    console.log('\n--- Test 6: Emergency Bypass Mode (Degraded Graceful Failure) ---');
    // Force ALL vendors to fail. Standard routing will find no healthy candidates.
    // System should trigger Emergency Bypass, selecting best historical vendor to try anyway.
    const emergencyRes = await fetch(`${BASE_URL}/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capability: 'PAN_VERIFICATION',
        // Make VendorB and VendorC also fail
        payload: { mockFail: true }
      })
    });
    const emergencyData = await emergencyRes.json();
    
    // In this case, since we passed mockFail to ALL, even the emergency attempt will fail.
    // So the server returns a 503 Service Unavailable, which is expected.
    assert(emergencyRes.status === 503, 'Emergency failure returns 503 Service Unavailable');
    assert(emergencyData.status === 'FAILED', 'Status is FAILED');
    assert(emergencyData.routingReason.includes('Emergency Bypass Mode activated') || emergencyData.routingReason.includes('Failed to route'), 'Emergency bypass attempt recorded');

    // ----------------------------------------------------
    // TEST 7: Agentic AI Natural Language Configurator
    // ----------------------------------------------------
    console.log('\n--- Test 7: POST /api/agent/config (AI Configurator) ---');
    const agentConfigRes = await fetch(`${BASE_URL}/api/agent/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Use VendorA for 80% traffic, VendorB for 20% traffic, capability is PAN_VERIFICATION, strategy is weighted, latency threshold is 2500ms'
      })
    });
    const agentConfigData = await agentConfigRes.json();
    assert(agentConfigRes.status === 200, 'Agent config parsing returns 200');
    assert(agentConfigData.status === 'SUCCESS', 'Agent config returns success');
    assert(agentConfigData.appliedConfig.strategy === 'weighted', 'Agent selected weighted strategy');
    assert(agentConfigData.appliedConfig.vendors.find(v => v.name === 'VendorA').weight === 80, 'VendorA weight set to 80%');

    // ----------------------------------------------------
    // TEST 8: Agentic AI Diagnostic Insights
    // ----------------------------------------------------
    console.log('\n--- Test 8: GET /api/agent/insights (AI Diagnostics) ---');
    const agentInsightsRes = await fetch(`${BASE_URL}/api/agent/insights`);
    const agentInsightsData = await agentInsightsRes.json();
    assert(agentInsightsRes.status === 200, 'Agent insights returns 200');
    assert(agentInsightsData.report.length > 0, 'Markdown report was generated');
    assert(agentInsightsData.report.includes('Executive Summary'), 'Report contains Executive Summary section');

  } catch (error) {
    console.error('[TEST SUITE CRITICAL ERROR]', error);
  } finally {
    // Kill the server process cleanly
    console.log('\n[TEST CLEANUP] Terminating Express server process.');
    server.kill();
    await sleep(1000);
    
    console.log('==================================================');
    console.log(`  INTEGRATION TEST SUMMARY:`);
    console.log(`  Passed: ${passed} / ${passed + failed}`);
    console.log(`  Failed: ${failed}`);
    console.log('==================================================');
    
    if (failed > 0) {
      process.exit(1);
    } else {
      process.exit(0);
    }
  }
}

runTests();
