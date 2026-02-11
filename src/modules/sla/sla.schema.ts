import { z } from 'zod';

export const CreateSlaRuleSchema = z.object({
  workflowId: z.uuid(),
  stateId: z.uuid().optional(),
  maxDurationMs: z.number().int().positive('maxDurationMs must be a positive integer').max(Number.MAX_SAFE_INTEGER),
  transitionId: z.uuid(),
});
export type CreateSlaRuleInput = z.infer<typeof CreateSlaRuleSchema>;

export const UpdateSlaRuleSchema = z.object({
  maxDurationMs: z.number().int().positive('maxDurationMs must be a positive integer').max(Number.MAX_SAFE_INTEGER).optional(),
  transitionId: z.uuid().optional(),
});
export type UpdateSlaRuleInput = z.infer<typeof UpdateSlaRuleSchema>;

export const ListSlaRulesQuerySchema = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  workflowId: z.uuid().optional(),
  stateId: z.uuid().optional(),
});
export type ListSlaRulesQuery = z.infer<typeof ListSlaRulesQuerySchema>;

export const ListSlaBreachesQuerySchema = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  resolved: z.enum(['true', 'false']).transform(v => v === 'true').optional(),
  slaRuleId: z.uuid().optional(),
  itemId: z.uuid().optional(),
});
export type ListSlaBreachesQuery = z.infer<typeof ListSlaBreachesQuerySchema>;
