import { Router } from 'express';
import * as itemsController from './items.controller.js';
import * as approvalsController from '../approvals/approvals.controller.js';
import * as auditController from '../audit/audit.controller.js';
import { requireRole } from '../../middleware/role.middleware.js';

export const itemRoutes = Router();

itemRoutes.post('/', requireRole('ADMIN', 'MEMBER'), itemsController.createItem);
itemRoutes.get('/', itemsController.listItems);
itemRoutes.get('/:id', itemsController.getItem);
itemRoutes.post('/:id/transitions', requireRole('ADMIN', 'MEMBER', 'APPROVER'), itemsController.transitionItem);
itemRoutes.get('/:id/transitions', itemsController.getAvailableTransitions);

itemRoutes.post('/:itemId/approval-requests', approvalsController.createApprovalRequest);
itemRoutes.get('/:itemId/approval-requests', approvalsController.listApprovalRequests);
itemRoutes.get('/:itemId/audit-logs', auditController.getItemAuditLogs);
