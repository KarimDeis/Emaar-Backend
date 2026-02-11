import { z } from "zod";

export const CreateApprovalRequestSchema = z.object({
  transitionId: z.uuid(),
  assigneeIds: z
    .array(z.uuid())
    .min(1, "Minimum 1 assignee is required")
    .max(50)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Duplicate assignee IDs",
    ),
});
export type CreateApprovalRequestInput = z.infer<
  typeof CreateApprovalRequestSchema
>;

export const CastVoteSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  comment: z.string().max(4000).optional(),
});
export type CastVoteInput = z.infer<typeof CastVoteSchema>;

export const CreateDelegationSchema = z.object({
  delegateId: z.uuid(),
  workflowId: z.uuid().optional(),
  validUntil: z.iso.datetime().optional(),
});
export type CreateDelegationInput = z.infer<typeof CreateDelegationSchema>;

export const ListDelegationsQuerySchema = z.object({
  direction: z.enum(["given", "received"]).default("given"),
  active: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
