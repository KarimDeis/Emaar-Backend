import { z } from 'zod';

export const CreateItemSchema = z.object({
  workflowId: z.uuid(),
  title: z.string().min(1).max(500),
  description: z.string().max(2000).optional().default(''),
});
export type CreateItemInput = z.infer<typeof CreateItemSchema>;

export const TransitionItemSchema = z.object({
  transitionId: z.uuid(),
  version: z.number().int().min(1),
});
export type TransitionItemInput = z.infer<typeof TransitionItemSchema>;

export const ListItemsQuerySchema = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  workflowId: z.uuid().optional(),
  stateId: z.uuid().optional(),
  createdBy: z.uuid().optional(),
});
export type ListItemsQuery = z.infer<typeof ListItemsQuerySchema>;
