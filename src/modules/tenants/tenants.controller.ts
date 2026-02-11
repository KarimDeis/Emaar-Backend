import { Request, Response } from 'express';
import * as tenantsService from './tenants.service.js';
import { CreateTenantSchema, AddMemberSchema, UpdateMemberRoleSchema, PaginationQuerySchema } from './tenants.schema.js';
import { TenantRole } from '../../generated/prisma/client.js';
import { UserIdParamSchema } from '../../shared/schemas.js';

export async function listTenants(req: Request, res: Response) {
  const userId = req.user!.sub;
  const tenants = await tenantsService.listUserTenants(userId);
  res.json({ data: tenants });
}

export async function createTenant(req: Request, res: Response) {
  const input = CreateTenantSchema.parse(req.body);
  const userId = req.user!.sub;
  const tenant = await tenantsService.createTenant(input, userId);
  res.status(201).json({ data: tenant });
}

export async function listMembers(req: Request, res: Response) {
  const { tenantId } = req.tenantContext!;
  const { cursor, limit } = PaginationQuerySchema.parse(req.query);
  const result = await tenantsService.listMembers(tenantId, cursor, limit);
  res.json({ data: result.data, meta: { pagination: result.pagination } });
}

export async function addMember(req: Request, res: Response) {
  const { tenantId, userId: actorId } = req.tenantContext!;
  const input = AddMemberSchema.parse(req.body);
  const membership = await tenantsService.addMemberByEmail(tenantId, input.email, input.role as TenantRole, actorId);
  res.status(201).json({ data: membership });
}

export async function updateMemberRole(req: Request, res: Response) {
  const { userId: targetUserId } = UserIdParamSchema.parse(req.params);
  const { tenantId, userId: actorId } = req.tenantContext!;
  const input = UpdateMemberRoleSchema.parse(req.body);
  const membership = await tenantsService.updateMemberRole(tenantId, targetUserId, input.role as TenantRole, actorId);
  res.json({ data: membership });
}
