import { Request, Response } from 'express';
import * as slaService from './sla.service.js';
import {
  CreateSlaRuleSchema,
  UpdateSlaRuleSchema,
  ListSlaRulesQuerySchema,
  ListSlaBreachesQuerySchema,
} from './sla.schema.js';
import { IdParamSchema } from '../../shared/schemas.js';

export async function createSlaRule(req: Request, res: Response) {
  const input = CreateSlaRuleSchema.parse(req.body);
  const { tenantId, userId } = req.tenantContext!;
  const rule = await slaService.createSlaRule(tenantId, input, userId);
  res.status(201).json({ data: rule });
}

export async function getSlaRule(req: Request, res: Response) {
  const { id } = IdParamSchema.parse(req.params);
  const { tenantId } = req.tenantContext!;
  const rule = await slaService.getSlaRule(tenantId, id);
  res.json({ data: rule });
}

export async function listSlaRules(req: Request, res: Response) {
  const { tenantId } = req.tenantContext!;
  const filters = ListSlaRulesQuerySchema.parse(req.query);
  const result = await slaService.listSlaRules(tenantId, filters);
  res.json({ data: result.data, meta: { pagination: result.pagination } });
}

export async function updateSlaRule(req: Request, res: Response) {
  const { id } = IdParamSchema.parse(req.params);
  const input = UpdateSlaRuleSchema.parse(req.body);
  const { tenantId, userId } = req.tenantContext!;
  const rule = await slaService.updateSlaRule(tenantId, id, input, userId);
  res.json({ data: rule });
}

export async function deleteSlaRule(req: Request, res: Response) {
  const { id } = IdParamSchema.parse(req.params);
  const { tenantId, userId } = req.tenantContext!;
  await slaService.deleteSlaRule(tenantId, id, userId);
  res.status(204).end();
}

export async function listSlaBreaches(req: Request, res: Response) {
  const { tenantId } = req.tenantContext!;
  const filters = ListSlaBreachesQuerySchema.parse(req.query);
  const result = await slaService.listSlaBreaches(tenantId, filters);
  res.json({ data: result.data, meta: { pagination: result.pagination } });
}

export async function resolveBreach(req: Request, res: Response) {
  const { id } = IdParamSchema.parse(req.params);
  const { tenantId, userId } = req.tenantContext!;
  const breach = await slaService.resolveBreach(tenantId, id, userId);
  res.json({ data: breach });
}

export async function checkBreaches(req: Request, res: Response) {
  const { tenantId, userId } = req.tenantContext!;
  const result = await slaService.checkAllBreaches(tenantId, userId);
  res.json({ data: result });
}
