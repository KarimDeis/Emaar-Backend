import { z } from 'zod';

const StateInputSchema = z.object({
  name: z.string().min(1).max(100),
  stateType: z.enum(['INITIAL', 'INTERMEDIATE', 'TERMINAL']),
  position: z.number().int().min(0),
});

const TransitionInputSchema = z.object({
  fromStateName: z.string().min(1).max(100),
  toStateName: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  requiresApproval: z.boolean().default(false),
  approvalStrategy: z.enum(['SINGLE', 'ALL', 'QUORUM']).optional(),
  approvalQuorum: z.number().int().min(1).optional(),
  allowedRoles: z.array(z.enum(['ADMIN', 'MEMBER', 'APPROVER'])).optional(),
  rejectToStateName: z.string().min(1).max(100).optional(),
});

export const CreateWorkflowSchema = z.object({
  name: z.string().min(1).max(255),
  states: z.array(StateInputSchema).min(1).max(50),
  transitions: z.array(TransitionInputSchema).min(1).max(200),
});
export type CreateWorkflowInput = z.infer<typeof CreateWorkflowSchema>;

export const ListWorkflowsQuerySchema = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  active: z.enum(['true', 'false']).transform(v => v === 'true').optional(),
});
