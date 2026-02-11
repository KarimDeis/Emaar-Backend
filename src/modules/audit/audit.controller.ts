import { Request, Response } from 'express';
import * as auditService from './audit.service.js';
import { ListAuditLogsQuerySchema } from './audit.schema.js';
import { ItemIdParamSchema, ItemAuditLogsQuerySchema } from '../../shared/schemas.js';
import { ValidationError } from '../../shared/errors.js';

export async function listAuditLogs(req: Request, res: Response) {
  if (!req.tenantContext) throw new ValidationError('Tenant ID is required');
  const { tenantId } = req.tenantContext;
  const filters = ListAuditLogsQuerySchema.parse(req.query);
  const result = await auditService.listAuditLogs(tenantId, filters);
  res.json({ data: result.data, meta: { pagination: result.pagination } });
}

export async function getItemAuditLogs(req: Request, res: Response) {
  if (!req.tenantContext) throw new ValidationError('Tenant ID is required');
  const { itemId } = ItemIdParamSchema.parse(req.params);
  const { tenantId } = req.tenantContext;
  const { cursor, limit } = ItemAuditLogsQuerySchema.parse(req.query);
  const result = await auditService.getItemAuditLogs(tenantId, itemId, { cursor, limit });
  res.json({ data: result.data, meta: { pagination: result.pagination } });
}
