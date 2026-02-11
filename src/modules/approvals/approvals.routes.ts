import { Router } from 'express';
import * as approvalsController from './approvals.controller.js';
import { requireRole } from '../../middleware/role.middleware.js';

export const approvalRequestRoutes = Router();
approvalRequestRoutes.post('/:id/vote', approvalsController.castVote);

export const approvalDelegationRoutes = Router();
approvalDelegationRoutes.post('/', requireRole('APPROVER', 'ADMIN'), approvalsController.createDelegation);
approvalDelegationRoutes.get('/', approvalsController.listDelegations);
approvalDelegationRoutes.delete('/:id', approvalsController.revokeDelegation);
