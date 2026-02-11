import { Router } from 'express';
import * as workflowsController from './workflows.controller.js';
import { requireRole } from '../../middleware/role.middleware.js';

export const workflowRoutes = Router();

workflowRoutes.post('/', requireRole('ADMIN'), workflowsController.createWorkflow);
workflowRoutes.get('/', workflowsController.listWorkflows);
workflowRoutes.get('/:id', workflowsController.getWorkflow);
workflowRoutes.put('/:id', requireRole('ADMIN'), workflowsController.updateWorkflow);
workflowRoutes.get('/:id/versions', workflowsController.getWorkflowVersions);
