import { Request, Response } from 'express';
import * as itemsService from './items.service.js';
import { CreateItemSchema, TransitionItemSchema, ListItemsQuerySchema } from './items.schema.js';
import { IdParamSchema } from '../../shared/schemas.js';
import { ValidationError } from '../../shared/errors.js';

export async function createItem(req: Request, res: Response) {
  if (!req.tenantContext) throw new ValidationError('Tenant ID is required to create items');
  const input = CreateItemSchema.parse(req.body);
  const { tenantId, userId } = req.tenantContext;
  const item = await itemsService.createItem(tenantId, input, userId);
  res.status(201).json({ data: item });
}

export async function getItem(req: Request, res: Response) {
  if (!req.tenantContext) throw new ValidationError('Tenant ID is required to view item details');
  const { id } = IdParamSchema.parse(req.params);
  const { tenantId, userId, role } = req.tenantContext;
  const item = await itemsService.getItem(tenantId, id, role, userId);
  res.json({ data: item });
}

export async function listItems(req: Request, res: Response) {
  const filters = ListItemsQuerySchema.parse(req.query);

  if (req.tenantContext) {
    const { tenantId, userId, role } = req.tenantContext;
    const result = await itemsService.listItems(tenantId, filters, userId, role);
    res.json({ data: result.data, meta: { pagination: result.pagination } });
  } else {
    const userId = req.user!.sub;
    const result = await itemsService.listMyItems(userId, filters);
    res.json({ data: result.data, meta: { pagination: result.pagination } });
  }
}

export async function transitionItem(req: Request, res: Response) {
  if (!req.tenantContext) throw new ValidationError('Tenant ID is required for transitions');
  const { id } = IdParamSchema.parse(req.params);
  const input = TransitionItemSchema.parse(req.body);
  const { tenantId, userId, role } = req.tenantContext;
  const item = await itemsService.transitionItem(tenantId, id, input, userId, role);
  res.json({ data: item });
}

export async function getAvailableTransitions(req: Request, res: Response) {
  if (!req.tenantContext) throw new ValidationError('Tenant ID is required for transitions');
  const { id } = IdParamSchema.parse(req.params);
  const { tenantId, role, userId } = req.tenantContext;
  const transitions = await itemsService.getAvailableTransitions(tenantId, id, role, userId);
  res.json({ data: transitions });
}
