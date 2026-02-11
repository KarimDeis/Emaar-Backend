import { Router } from 'express';
import * as auditController from './audit.controller.js';
import { requireRole } from '../../middleware/role.middleware.js';

export const auditRoutes = Router();

auditRoutes.get('/', requireRole('ADMIN'), auditController.listAuditLogs);
