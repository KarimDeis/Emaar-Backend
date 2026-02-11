import { Router } from 'express';
import * as tenantsController from './tenants.controller.js';
import { tenantMiddleware } from '../../middleware/tenant.middleware.js';
import { requireRole } from '../../middleware/role.middleware.js';
import { idempotencyMiddleware } from '../../middleware/idempotency.middleware.js';

export const tenantRoutes = Router();

tenantRoutes.get('/', tenantsController.listTenants);
tenantRoutes.post('/', tenantsController.createTenant);

tenantRoutes.get('/:tenantId/members', tenantMiddleware(), tenantsController.listMembers);
tenantRoutes.post('/:tenantId/members', tenantMiddleware(), idempotencyMiddleware, requireRole('ADMIN'), tenantsController.addMember);
tenantRoutes.patch('/:tenantId/members/:userId', tenantMiddleware(), requireRole('ADMIN'), tenantsController.updateMemberRole);
