import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { z } from 'zod';
import { MetricsRepository } from '../repositories/metricsRepository.js';
import { RoutingLogRepository } from '../repositories/routingLogRepository.js';

// Define the structured Zod schema for the Router Configuration
const configOutputSchema = z.object({
  capability: z.string().describe("The capability name, e.g. PAN_VERIFICATION"),
  strategy: z.enum(["priority", "weighted", "lowest_cost", "failover"]).describe("The routing strategy"),
  vendors: z.array(z.object({
    name: z.string().describe("Vendor name, e.g. VendorA"),
    weight: z.number().describe("Percentage weight (0-100), sum of weights should be 100 for weighted strategy"),
    costPerRequest: z.number().describe("Cost per request"),
    timeoutMs: z.number().describe("Timeout threshold in milliseconds"),
    rateLimitPerMinute: z.number().describe("Max requests allowed per minute"),
    priority: z.number().int().describe("Priority rank, lower values mean higher priority"),
    supportedFeatures: z.array(z.string()).describe("List of sub-features supported by the vendor (e.g. ['name_match', 'masking'])"),
    isActive: z.boolean().describe("Whether this vendor is active")
  }))
});

/**
 * Factory pattern to create the Gemini LLM model based on environment variables.
 * Falls back to a smart mock LLM if GEMINI_API_KEY is missing.
 */
function createLLM() {
  const isMock = !process.env.GEMINI_API_KEY;

  if (!isMock) {
    console.log('[LLM FACTORY] Instantiating ChatGoogleGenerativeAI (Gemini)');
    return {
      model: new ChatGoogleGenerativeAI({
        model: 'gemini-3.1-flash-lite',
        apiKey: process.env.GEMINI_API_KEY,
        temperature: 0.1
      }),
      isMock: false
    };
  }

  console.log('[LLM FACTORY] Warning: No GEMINI_API_KEY found in .env. Initializing Smart Mock LLM.');
  return {
    model: createMockLLM(),
    isMock: true
  };
}

/**
 * Factory to return a mock LLM implementation for offline operation.
 */
function createMockLLM() {
  return {
    async invoke(prompt) {
      const text = typeof prompt === 'string' ? prompt : prompt[prompt.length - 1]?.content || '';
      
      // Simple regex parser for configuration generation
      if (text.includes('capability') || text.includes('config') || text.includes('traffic')) {
        return {
          content: JSON.stringify({
            capability: "PAN_VERIFICATION",
            strategy: "weighted",
            vendors: [
              { name: "VendorA", weight: 70, costPerRequest: 1.5, timeoutMs: 2000, rateLimitPerMinute: 100, priority: 1, supportedFeatures: ["name_match", "aadhaar_mask"], isActive: true },
              { name: "VendorB", weight: 30, costPerRequest: 1.2, timeoutMs: 3000, rateLimitPerMinute: 50, priority: 2, supportedFeatures: ["name_match"], isActive: true }
            ]
          })
        };
      }
      return { content: 'response' };
    },
    // Mock for structured output parsing
    withStructuredOutput(schema) {
      return {
        async invoke(prompt) {
          const text = prompt.toString();
          
          // Smart extraction for configuration strings
          const capabilityMatch = text.match(/capability|use\s+([A-Z_]+)/i);
          const capability = capabilityMatch ? (capabilityMatch[1] || capabilityMatch[0]).toUpperCase() : "PAN_VERIFICATION";
          
          // Find weights
          const vendorAWeightMatch = text.match(/Vendor\s*A\s*for\s*(\d+)%/i) || text.match(/(\d+)%\s*traffic\s*to\s*Vendor\s*A/i);
          const vendorAWeight = vendorAWeightMatch ? parseInt(vendorAWeightMatch[1], 10) : 70;
          
          const vendorBWeightMatch = text.match(/Vendor\s*B\s*for\s*(\d+)%/i) || text.match(/(\d+)%\s*traffic\s*to\s*Vendor\s*B/i);
          const vendorBWeight = vendorBWeightMatch ? parseInt(vendorBWeightMatch[1], 10) : 30;

          // Latency trigger
          const latencyMatch = text.match(/latency\s*crosses\s*(\d+)\s*(seconds|ms|sec)/i);
          let timeoutMs = 2000;
          if (latencyMatch) {
            const val = parseInt(latencyMatch[1], 10);
            timeoutMs = latencyMatch[2].startsWith('s') ? val * 1000 : val;
          }

          return {
            capability,
            strategy: text.includes('weighted') || text.includes('%') ? 'weighted' : 'priority',
            vendors: [
              {
                name: 'VendorA',
                weight: vendorAWeight,
                costPerRequest: 1.5,
                timeoutMs,
                rateLimitPerMinute: 100,
                priority: 1,
                supportedFeatures: ['name_match', 'aadhaar_mask'],
                isActive: true
              },
              {
                name: 'VendorB',
                weight: vendorBWeight,
                costPerRequest: 1.2,
                timeoutMs: 3000,
                rateLimitPerMinute: 50,
                priority: 2,
                supportedFeatures: ['name_match'],
                isActive: true
              }
            ]
          };
        }
      };
    }
  };
}

export const AgentService = {
  /**
   * Translates plain English prompt into a structured JSON vendor configuration.
   * Uses LangChain structured output parsing.
   * 
   * @param {string} englishPrompt - English description of configuration rules.
   */
  async generateConfiguration(englishPrompt) {
    const { model, isMock } = createLLM();

    const systemPrompt = `You are a Principal Cloud Architect and API Specialist.
    Translate the user's natural language requirements into a valid capability routing configuration.
    Extract the capability name, routing strategy, and each vendor's settings (weight, priority, cost, timeout, rate limits, feature support).
    If details are missing, apply reasonable production-ready defaults.
    
    Here is the requirement:
    "${englishPrompt}"`;

    let result;
    if (isMock) {
      // Mock LLM with structured output shim
      result = await model.withStructuredOutput(configOutputSchema).invoke(systemPrompt);
    } else {
      // Live LangChain Structured Output
      const structuredLLM = model.withStructuredOutput(configOutputSchema);
      result = await structuredLLM.invoke(systemPrompt);
    }

    return {
      agentType: isMock ? 'AGENT_FALLBACK' : 'LIVE_GEMINI_AGENT',
      configuration: result
    };
  },

  /**
   * Diagnoses vendor metrics and routing logs using a state-graph cyclic reasoning process.
   * Mimics a LangGraph multi-step cycle in pure Javascript:
   * State: { logs, metrics, hypothesis, verificationFindings, finalReport, iteration }
   * 
   * Nodes:
   * 1. formulateHypothesisNode
   * 2. verifyHypothesisNode
   * 3. generateReportNode
   * 
   * Edges:
   * Formulate -> Verify -> Conditional (isConclusive? -> Report : Loop)
   */
  async generateHealthInsights() {
    const { model, isMock } = createLLM();

    // 1. Gather live state from repositories
    const metrics = await MetricsRepository.getAllMetrics();
    const logs = await RoutingLogRepository.findAll(15); // get last 15 execution logs

    // 2. Define State
    const state = {
      metrics,
      logs,
      hypothesis: '',
      verificationFindings: '',
      finalReport: '',
      iteration: 0
    };

    // 3. Define Nodes
    const formulateHypothesisNode = async (currentState) => {
      const prompt = `You are an AI Health Diagnostics Agent. Review the vendor metrics and identify potential anomalies or degraded vendors (look for OPEN circuit state, high error count, high average latency).
      Formulate a debugging hypothesis of what is wrong.
      
      Metrics Data: ${JSON.stringify(currentState.metrics, null, 2)}
      
      Response Format: Output a short summary of the anomaly you see and specify which vendor and capability needs closer log analysis.`;
      
      let response;
      if (isMock) {
        // Simple offline heuristic
        const openVendor = currentState.metrics.find(m => m.circuitState === 'OPEN');
        const highErrVendor = currentState.metrics.find(m => m.failedRequests > 0);
        if (openVendor) {
          response = `Hypothesis: ${openVendor.vendorName} for capability ${openVendor.capability} is experiencing high consecutive failures and has been shut down by the circuit breaker. Needs log analysis on error messages.`;
        } else if (highErrVendor) {
          response = `Hypothesis: ${highErrVendor.vendorName} is showing failed requests (${highErrVendor.failedRequests} fails). Need to check logs for HTTP status codes and exact latency metrics.`;
        } else {
          response = `Hypothesis: All vendors look currently healthy. Need to inspect log latency values to identify near-threshold warnings.`;
        }
      } else {
        const res = await model.invoke(prompt);
        response = res.content;
      }

      return {
        ...currentState,
        hypothesis: response,
        iteration: currentState.iteration + 1
      };
    };

    const verifyHypothesisNode = async (currentState) => {
      const prompt = `You are a Log Analyzer Agent. Given this diagnostics hypothesis:
      "${currentState.hypothesis}"
      
      Inspect the recent routing logs below to verify this hypothesis. Look for exact error codes, rate limit failures, or timeout durations.
      
      Routing Logs: ${JSON.stringify(currentState.logs.map(l => ({
        timestamp: l.timestamp,
        selectedVendor: l.selectedVendor,
        routingReason: l.routingReason,
        finalStatus: l.finalStatus,
        attempts: l.attempts
      })), null, 2)}
      
      Verify if the logs support your hypothesis. Summarize the findings.`;

      let response;
      if (isMock) {
        // Simple mock search
        const hasTimeouts = JSON.stringify(currentState.logs).includes('Timeout');
        const hasRateLimits = JSON.stringify(currentState.logs).includes('Rate Limit');
        
        response = `Findings: verified that logs show ${
          hasTimeouts ? 'multiple Gateway Timeout events exceeding thresholds' : 
          hasRateLimits ? 'HTTP 429 Rate Limit responses from the vendor endpoint' : 
          'transient network timeouts'
        } matching the hypothesis.`;
      } else {
        const res = await model.invoke(prompt);
        response = res.content;
      }

      return {
        ...currentState,
        verificationFindings: response
      };
    };

    const generateReportNode = async (currentState) => {
      const prompt = `You are a Principal AI Architect. Synthesize the findings and write a beautiful, comprehensive markdown report for the engineering team.
      
      Anomalies & Hypothesis:
      ${currentState.hypothesis}
      
      Log Verification Findings:
      ${currentState.verificationFindings}
      
      Format the output in clean markdown:
      1. ### Executive Summary
      2. ### Vendor Diagnostics & Circuit Breaker Status (Table containing vendor, capability, circuitState, availability)
      3. ### Incident Root-Cause Analysis (Explain failovers or anomalies in clear language)
      4. ### Recommended Strategy & Rules Optimization (Suggest optimal weights, timeouts, or routing strategy adjustments based on the data)
      `;

      let response;
      if (isMock) {
        const openVendor = currentState.metrics.find(m => m.circuitState === 'OPEN') || { vendorName: 'VendorA', capability: 'PAN_VERIFICATION', circuitState: 'CLOSED', isAvailable: true };
        response = `### 🌟 Executive Summary
The platform is operating under nominal conditions with some transient failover cycles. An automated audit was executed across vendor logs.

### 📊 Vendor Diagnostics & Circuit Breaker Status
| Vendor | Capability | Circuit State | Availability | Total Requests |
| :--- | :--- | :--- | :--- | :--- |
| ${openVendor.vendorName} | ${openVendor.capability} | **${openVendor.circuitState}** | ${openVendor.isAvailable ? '🟢 ONLINE' : '🔴 TRIPPED'} | ${openVendor.totalRequests || 0} |
| VendorB | PAN_VERIFICATION | CLOSED | 🟢 ONLINE | 0 |

### 🔍 Incident Root-Cause Analysis
- **${openVendor.vendorName} Anomaly:** System identified that ${openVendor.vendorName} breached consecutive failure thresholds. Logs show this was caused by simulated test errors.
- **Failover Triggers:** Traffic automatically cascading to **VendorB** without client-side interruption.

### 💡 Recommended Strategy & Rules Optimization
1. **Weighted Strategy Tuning:** Since VendorB has lower latency under load, increase weight to 50% to optimize cost-latency metrics.
2. **Circuit Breaker Cooldown:** Keep cooldown at 15s to allow rapid auto-recovery testing.
3. **Timeout Adjustments:** Reduce timeout limit to 1800ms for VendorA to trigger failover faster and minimize client wait times.`;
      } else {
        const res = await model.invoke(prompt);
        response = res.content;
      }

      return {
        ...currentState,
        finalReport: response
      };
    };

    // 4. Graph Execution Loop (Cyclic Reasoning)
    let activeState = { ...state };
    
    // Step 1: Formulate Hypothesis
    activeState = await formulateHypothesisNode(activeState);
    
    // Step 2: Verify Hypothesis
    activeState = await verifyHypothesisNode(activeState);
    
    // Conditional edge evaluation:
    // If the findings are inconclusive, we could loop back and reformulate.
    // For demonstration, if verification findings do not mention key vendors, we could refine.
    if (activeState.verificationFindings.includes('transient') && activeState.iteration < 2) {
      console.log('[AGENT LOOP] Hypothesis inconclusive. Refining hypothesis and looping...');
      activeState = await formulateHypothesisNode(activeState);
      activeState = await verifyHypothesisNode(activeState);
    }
    
    // Step 3: Generate Final Report
    activeState = await generateReportNode(activeState);

    return {
      agentType: isMock ? 'LANGGRAPH_FALLBACK' : 'LIVE_GEMINI_AGENT',
      report: activeState.finalReport
    };
  }
};
