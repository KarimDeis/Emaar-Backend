import { Request, Response } from 'express';
import * as workflowsService from './workflows.service.js';
import { CreateWorkflowSchema, ListWorkflowsQuerySchema } from './workflows.schema.js';
import { IdParamSchema } from '../../shared/schemas.js';

export async function createWorkflow(req: Request, res: Response) {
  const input = CreateWorkflowSchema.parse(req.body);
  const { tenantId, userId } = req.tenantContext!;
  const workflow = await workflowsService.createWorkflow(tenantId, input, userId);
  res.status(201).json({ data: workflow });
}

export async function getWorkflow(req: Request, res: Response) {
  const { id } = IdParamSchema.parse(req.params);
  const { tenantId } = req.tenantContext!;
  const workflow = await workflowsService.getWorkflow(tenantId, id);
  res.json({ data: workflow });
}

export async function listWorkflows(req: Request, res: Response) {
  const { tenantId } = req.tenantContext!;
  const filters = ListWorkflowsQuerySchema.parse(req.query);
  const result = await workflowsService.listWorkflows(tenantId, filters);
  res.json({ data: result.data, meta: { pagination: result.pagination } });
}

export async function updateWorkflow(req: Request, res: Response) {
  const { id } = IdParamSchema.parse(req.params);
  const input = CreateWorkflowSchema.parse(req.body);
  const { tenantId, userId } = req.tenantContext!;
  const workflow = await workflowsService.updateWorkflow(tenantId, id, input, userId);
  res.json({ data: workflow });
}

export async function getWorkflowVersions(req: Request, res: Response) {
  const { id } = IdParamSchema.parse(req.params);
  const { tenantId } = req.tenantContext!;
  const versions = await workflowsService.getWorkflowVersions(tenantId, id);
  res.json({ data: versions });
}
