import express from 'express';
import { VendorController } from './controllers/vendorController.js';
import { RouteController } from './controllers/routeController.js';
import { MetricsController } from './controllers/metricsController.js';
import { LogController } from './controllers/logController.js';
import { HealthController } from './controllers/healthController.js';
import { AgentController } from './controllers/agentController.js';
import { validateBody, capabilityConfigSchema, vendorStatusUpdateSchema, routeRequestSchema } from './middlewares/validate.js';

const router = express.Router();

// System Health
router.get('/health', HealthController.getHealth);

// Vendor Configuration Management
router.post('/vendors', validateBody(capabilityConfigSchema), VendorController.createCapability);
router.put('/vendors/:capability', validateBody(capabilityConfigSchema), VendorController.updateCapability);
router.patch('/vendors/:capability/status', validateBody(vendorStatusUpdateSchema), VendorController.updateVendorStatus);
router.get('/vendors', VendorController.getConfigurations);

// Core Routing Ingestion
router.post('/route', validateBody(routeRequestSchema), RouteController.handleRoute);

// Metrics & Log Audits
router.get('/vendor-metrics', MetricsController.getMetrics);
router.get('/routing-logs', LogController.getLogs);

// Agentic AI Orchestrator
router.post('/api/agent/config', AgentController.generateConfig);
router.get('/api/agent/insights', AgentController.generateInsights);

export default router;
