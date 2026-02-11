import { Request, Response } from 'express';
import * as approvalsService from './approvals.service.js';
import { CreateApprovalRequestSchema, CastVoteSchema, CreateDelegationSchema, ListDelegationsQuerySchema } from './approvals.schema.js';
import { IdParamSchema, ItemIdParamSchema } from '../../shared/schemas.js';
import { ValidationError } from '../../shared/errors.js';
import { z } from 'zod';

function requireTenantContext(req: Request) {
  if (!req.tenantContext) throw new ValidationError('Tenant ID is required');
  return req.tenantContext;
}

export async function createApprovalRequest(req: Request, res: Response) {
  const { itemId } = ItemIdParamSchema.parse(req.params);
  const input = CreateApprovalRequestSchema.parse(req.body);
  const { tenantId, userId } = requireTenantContext(req);
  const result = await approvalsService.createApprovalRequest(tenantId, itemId, input, userId);
  res.status(201).json({ data: result });
}

export async function listApprovalRequests(req: Request, res: Response) {
  const { itemId } = ItemIdParamSchema.parse(req.params);
  const { tenantId, userId, role } = requireTenantContext(req);
  const querySchema = z.object({
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  });
  const { cursor, limit } = querySchema.parse(req.query);
  const result = await approvalsService.listApprovalRequests(tenantId, itemId, userId, role, cursor, limit);
  res.json({ data: result.data, meta: { pagination: result.pagination } });
}

export async function castVote(req: Request, res: Response) {
  const { id: approvalRequestId } = IdParamSchema.parse(req.params);
  const input = CastVoteSchema.parse(req.body);
  const { tenantId, userId } = requireTenantContext(req);
  const result = await approvalsService.castVote(tenantId, approvalRequestId, input, userId);
  res.json({ data: result });
}

export async function createDelegation(req: Request, res: Response) {
  const input = CreateDelegationSchema.parse(req.body);
  const { tenantId, userId, role } = requireTenantContext(req);
  const result = await approvalsService.createDelegation(tenantId, input, userId, role);
  res.status(201).json({ data: result });
}

export async function listDelegations(req: Request, res: Response) {
  const { tenantId, userId } = requireTenantContext(req);
  const { direction, active, cursor, limit } = ListDelegationsQuerySchema.parse(req.query);
  const result = await approvalsService.listDelegations(tenantId, userId, direction, active, cursor, limit);
  res.json({ data: result.data, meta: { pagination: result.pagination } });
}

export async function revokeDelegation(req: Request, res: Response) {
  const { id } = IdParamSchema.parse(req.params);
  const { tenantId, userId } = requireTenantContext(req);
  const result = await approvalsService.revokeDelegation(tenantId, id, userId);
  res.json({ data: result });
}
