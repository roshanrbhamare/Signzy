import { z } from 'zod';

// ----------------------------------------------------
// 1. Vendor Schemas
// ----------------------------------------------------
export const vendorSchema = z.object({
  name: z.string().min(1, 'Vendor name is required'),
  weight: z.number().nonnegative().default(0),
  costPerRequest: z.number().nonnegative().default(0),
  timeoutMs: z.number().positive().default(2000),
  rateLimitPerMinute: z.number().positive().default(60),
  priority: z.number().int().positive().default(1),
  supportedFeatures: z.array(z.string()).default([]),
  isActive: z.boolean().default(true)
});

export const capabilityConfigSchema = z.object({
  capability: z.string().min(1, 'Capability is required'),
  strategy: z.enum(['priority', 'weighted', 'lowest_cost', 'failover', 'health_based']),
  vendors: z.array(vendorSchema).min(1, 'At least one vendor is required')
});

export const vendorStatusUpdateSchema = z.object({
  vendorName: z.string().min(1, 'Vendor name is required'),
  isActive: z.boolean().optional(),
  forceCircuitState: z.enum(['CLOSED', 'OPEN', 'HALF-OPEN']).optional()
});

// ----------------------------------------------------
// 2. Route Request Schema
// ----------------------------------------------------
export const routeRequestSchema = z.object({
  capability: z.string().min(1, 'Capability name is required'),
  payload: z.object({}).catchall(z.any()).default({}),
  requirements: z.object({
    maxLatencyMs: z.number().positive().optional(),
    preferLowCost: z.boolean().optional(),
    requiredFeatures: z.array(z.string()).optional()
  }).optional().default({})
});

// ----------------------------------------------------
// 3. Validation Middleware Generator
// ----------------------------------------------------
/**
 * Creates an Express middleware that validates req.body against a Zod schema.
 * If validation fails, it aborts the request with a 400 Bad Request and the Zod error details.
 * If validation succeeds, it assigns the parsed (and coerced/defaulted) value back to req.body.
 */
export function validateBody(schema) {
  return (req, res, next) => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Validation failed',
          errors: error.errors
        });
      }
      next(error);
    }
  };
}
