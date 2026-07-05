# AI Integration & Usage Documentation

This document outlines how Agentic AI was integrated directly into the **Intelligent Vendor Routing Platform** to satisfy the "Bonus: Agentic AI" requirements. 

*(Note: The core routing platform and architecture were designed and written entirely by me. This document details the AI features built inside the application).*

---

## 1. AI Models & Libraries Used
- **Model:** gemini-3.1-flash-lite 
- **Frameworks:** `@langchain/google-genai`, `@langchain/core`, `zod`
- **Purpose:** To provide dynamic configuration generation and autonomous health diagnostics natively within the platform.

---

## 2. Feature 1: The AI Configurator (`POST /api/agent/config`)
I integrated LangChain's structured output parsers to allow clients to configure the router using plain English.
- **How it works:** The system takes a natural language string, injects it into a strict prompt template, and forces the Gemini model to return a structured JSON response that strictly adheres to my predefined Zod schema.
- **Example Usage:** A user can say *"Route 80% to VendorA and 20% to VendorB"* and the AI automatically translates this into the exact `weighted` strategy JSON required by the routing database.

---

## 3. Feature 2: Diagnostics Agent (`GET /api/agent/insights`)
I built a multi-step cyclic reasoning agent designed to act as an autonomous Site Reliability Engineer.
- **How it works:** The agent fetches the last 50 routing logs and real-time vendor metrics from the in-memory database. It then enters a "thinking loop" where it formulates a hypothesis about which vendors are failing (e.g., due to high latency or `OPEN` circuit breakers).
- **Output:** It generates a comprehensive Markdown report summarizing the health of the platform, explaining why certain vendors were bypassed, and suggesting optimal fallback rules.

---

## 4. Graceful Degradation & Mocking
To ensure the platform remains testable even without an active `GEMINI_API_KEY`, I implemented a robust local Mock Simulator. If the API key is missing from the `.env` file, the system gracefully falls back to a regex-based parser that mimics the AI's behavior, ensuring the test suite and application never crash.
