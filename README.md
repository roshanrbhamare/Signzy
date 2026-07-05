# Intelligent Vendor Routing Platform

This repository contains my implementation of a complete, production-ready, and resilient backend system built in Node.js (ES Modules in JavaScript) using Express.js and LangChain. The platform exposes a unified API layer that hides multiple third-party vendors (for KYC, OCR, SMS, etc.) from clients and dynamically routes traffic using specific mathematical/logical strategies, sliding-window rate limits, local concurrency mutexes, a 3-state circuit breaker, and real-time health metrics.

---

## 🚀 Key Features & Edge-Case Architecture

### 1. Extensible Strategy Pattern Routing
The system supports multiple routing strategies configured per capability:
- **Priority-Based Routing:** Routes strictly by the vendor's assigned priority rank (lower rank index = higher priority).
- **Weighted Routing:** Distributes requests statistically based on assigned percentage weights.
- **Lowest Cost Routing:** Evaluates functional vendors and selects the one with the minimum `costPerRequest`.
- **Health/Failover Routing:** Optimizes dynamically by picking vendors with closed circuit breakers and lowest rolling average latency.

### 2. Time-Windowed Rate Limiting & Concurrency Mutex
- **Sliding-Window Rate Limiting:** Tracks exact request timestamps inside a rolling 60-second window to prevent rate-limit breaches (clearing out elements older than 60s).
- **Concurrency Mutex:** Tracks `activeConcurrentRequests` per vendor. Secures a slot atomically before starting the async vendor simulation, preventing race conditions under high concurrent load.

### 3. Three-State Circuit Breaker State Machine
Evolves availability checks into a formal state machine:
- `CLOSED`: Vendor is healthy. All traffic flows normally.
- `OPEN`: Tripped after 3 consecutive failures or if rolling error rate > 50%. Requests automatically bypass the vendor.
- `HALF-OPEN`: After a 15-second cooldown period, allows a controlled percentage (20% probe rate) of traffic to test vendor recovery. If successful, transitions to `CLOSED`; if it fails, trips back to `OPEN`.

### 4. Emergency Override (Graceful Degraded Failures)
If all candidates fail metrics/concurrency checks, the engine enters **Emergency Bypass Mode** and attempts execution on the vendor with the highest historical availability or lowest priority index. It only throws a hard `503 Service Unavailable` if the emergency attempt also fails.

### 5. Agentic AI Layer (LangChain Integration)
- **Natural Language Configurator:** Translates plain-English text inputs (e.g., *"Use VendorA for 70% traffic, VendorB for 30%..."*) directly into structured JSON configurations and applies them to the database.
- **Log & Health Insights Agent:** Employs a cyclic reasoning loop (Formulate Hypothesis -> Scan Logs -> Loop/Refine -> Report) to identify degraded vendors and suggest optimized routing parameters. Includes a local Mock Agent Simulator if no API keys are present.

---

## 🛠️ System Architecture Diagram

![System Architecture](system_architecture.png)

---

## 📂 Project Structure

```text
├── db.json                     # Database storage file (auto-generated)
├── package.json                # Project dependencies and npm scripts
├── .env.example                # Template for environment configuration
├── scripts/
│   └── test-routing.js         # Comprehensive integration test suite
└── src/
    ├── app.js                  # Express bootstrap entrypoint
    ├── routes.js               # Route registry
    ├── controllers/
    │   ├── agentController.js  # AI Agent endpoint controller
    │   ├── healthController.js # System heartbeat controller
    │   ├── logController.js    # Routing logs controller
    │   ├── metricsController.js# Vendor metrics controller
    │   └── vendorController.js # Vendor configuration controller
    ├── repositories/
    │   ├── db.js               # Database helper with JSON persistence
    │   ├── metricsRepository.js# Vendor metrics repository
    │   ├── routingLogRepository.js # Audit logs repository
    │   └── vendorRepository.js # Capability rule repository
    └── services/
        ├── agentService.js     # LangChain & LangGraph logic
        ├── metricsService.js   # Circuit breaker & concurrency manager
        ├── routingEngine.js    # Core dynamic cascading router
        └── vendorService.js    # Mock vendor simulator
```

---

## ⚙️ Setup & Deployment Blueprint

### Prerequisites
- Node.js (v18.0.0 or higher recommended)
- npm (v9.0.0 or higher)

### Installation
1. Copy the project files to your working directory.
2. Install dependencies:
   ```bash
   npm install
   ```

### Configuration
1. Copy the `.env.example` file to `.env`:
   ```bash
   copy .env.example .env
   ```
2. Open `.env` and fill in your API keys (optional):
   ```ini
   PORT=3000
   GEMINI_API_KEY=your-gemini-api-key-here
   ```
   *If keys are omitted, the agent will gracefully fall back to the built-in smart mock simulator.*

### Running the Server
To start the server locally:
```bash
npm start
```
The server will bind to port `3000` (or the configured `PORT` in `.env`) and print:
`Intelligent Vendor Routing Platform running on http://localhost:3000`

---

## 🧪 Running Integration Tests
I have provided a comprehensive, zero-dependency integration test runner that validates all strategies, failovers, circuit breakers, rate limits, emergency overrides, and agent endpoints:
```bash
npm test
```

---

## 📖 API Reference

### 1. Vendor Configuration Management

#### POST `/vendors`
Registers a brand-new capability configuration.
- **Payload:**
  ```json
  {
    "capability": "PAN_VERIFICATION",
    "strategy": "weighted",
    "vendors": [
      { "name": "VendorA", "weight": 70, "costPerRequest": 1.5, "timeoutMs": 2000, "rateLimitPerMinute": 100, "priority": 1 },
      { "name": "VendorB", "weight": 30, "costPerRequest": 1.2, "timeoutMs": 3000, "rateLimitPerMinute": 50, "priority": 2 }
    ]
  }
  ```
- **Response:** `201 Created` with the saved configuration.

#### PUT `/vendors/:capability`
Structurally updates/replaces an existing capability configuration.
- **URL Parameter:** `capability` (e.g. `PAN_VERIFICATION`)
- **Payload:** Same configuration structure as `POST`.
- **Response:** `200 OK`.

#### PATCH `/vendors/:capability/status`
Updates administrative fields or forces circuit breaker state overrides.
- **Payload:**
  ```json
  {
    "vendorName": "VendorA",
    "isActive": false,
    "forceCircuitState": "CLOSED"
  }
  ```
- **Response:** `200 OK`.

#### GET `/vendors`
Returns all capability rules currently registered in the system database.

---

### 2. Core Routing Ingestion

#### POST `/route`
Core endpoint to execute vendor routing with cascading failover.
- **Payload:**
  ```json
  {
    "capability": "PAN_VERIFICATION",
    "payload": { "pan": "ABCDE1234F", "name": "Rahul Sharma" },
    "requirements": { "maxLatencyMs": 2000, "preferLowCost": true }
  }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "status": "SUCCESS",
    "vendorUsed": "VendorB",
    "routingReason": "VendorB selected. Fallback occurred because: VendorA skipped: Circuit breaker is OPEN (failures: 2)",
    "latencyMs": 755,
    "cost": 1.2,
    "response": {
      "panStatus": "VALID",
      "nameMatch": true,
      "verifiedBy": "VendorB",
      "verificationTimestamp": "2026-07-05T03:39:17.476Z"
    }
  }
  ```
- **Failure Response (503 Service Unavailable):**
  If all vendors fail (even in Emergency Mode), returns a detailed failure trace:
  ```json
  {
    "status": "FAILED",
    "message": "Routing Failure: All vendor options for capability 'PAN_VERIFICATION' failed.",
    "routingReason": "Failed to route capability PAN_VERIFICATION. Tried all vendors.",
    "attempts": [
      { "vendorName": "VendorA", "success": false, "latencyMs": 2005, "cost": 0, "error": "Gateway Timeout" },
      { "vendorName": "VendorB", "success": false, "latencyMs": 450, "cost": 0, "error": "Network Error" }
    ]
  }
  ```

---

### 3. Monitoring & Audit Logs

#### GET `/vendor-metrics`
Exposes the live, rolling metrics of all vendors (latencies, success rates, rate-limit consumption, circuit breaker state).

#### GET `/routing-logs`
Exposes historical audit trail of routing logs with reasons and costs. Supports filtering by query param: `/routing-logs?limit=50`.

#### GET `/health`
Returns system heartbeat.

---

### 4. Agentic AI Endpoints

#### POST `/api/agent/config`
Uses the AI agent configurator to parse plain English and automatically update configuration rules in the database.
- **Payload:**
  ```json
  {
    "prompt": "Route 80% to VendorA and 20% to VendorB for PAN_VERIFICATION with weighted strategy, and set VendorA timeout to 2500ms"
  }
  ```
- **Response:** 
```json
{
  "status": "SUCCESS",
  "agentType": "MOCK_AGENT_FALLBACK",
  "message": "Successfully parsed natural language and updated routing configurations.",
  "appliedConfig": {
    "capability": "CAPABILITY",
    "strategy": "weighted",
    "vendors": [
      {
        "name": "VendorA",
        "weight": 70,
        "costPerRequest": 1.5,
        "timeoutMs": 2000,
        "rateLimitPerMinute": 100,
        "priority": 1,
        "supportedFeatures": [
          "name_match",
          "aadhaar_mask"
        ],
        "isActive": true
      },
      {
        "name": "VendorB",
        "weight": 30,
        "costPerRequest": 1.2,
        "timeoutMs": 3000,
        "rateLimitPerMinute": 50,
        "priority": 2,
        "supportedFeatures": [
          "name_match"
        ],
        "isActive": true
      }
    ]
  }
}
 ```
 
#### GET `/api/agent/insights`
Triggers the multi-step diagnostics agent. Returns a comprehensive markdown report.
- **Response:**
  ```json
  {
    "agentType": "MOCK_LANGGRAPH_FALLBACK",
    "report": "### 🌟 Executive Summary\n\nThe platform is operating under nominal conditions with some transient failover cycles. An automated audit was executed across vendor logs.\n\n### 📊 Vendor Diagnostics & Circuit Breaker Status\n| Vendor | Capability | Circuit State | Availability | Total Requests |\n| :--- | :--- | :--- | :--- | :--- |\n| VendorA | PAN_VERIFICATION | **OPEN** | 🔴 TRIPPED | 3 |\n| VendorB | PAN_VERIFICATION | CLOSED | 🟢 ONLINE | 0 |\n\n### 🔍 Incident Root-Cause Analysis\n- **VendorA Anomaly:** System identified that VendorA breached consecutive failure thresholds. Logs show this was caused by simulated test errors.\n- **Failover Triggers:** Traffic automatically cascading to **VendorB** without client-side interruption.\n\n### 💡 Recommended Strategy & Rules Optimization\n1. **Weighted Strategy Tuning:** Since VendorB has lower latency under load, increase weight to 50% to optimize cost-latency metrics.\n2. **Circuit Breaker Cooldown:** Keep cooldown at 15s to allow rapid auto-recovery testing.\n3. **Timeout Adjustments:** Reduce timeout limit to 1800ms for VendorA to trigger failover faster and minimize client wait times."
  }
  ```
