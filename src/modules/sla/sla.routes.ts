import { Router } from 'express';
import * as slaController from './sla.controller.js';
import { requireRole } from '../../middleware/role.middleware.js';

export const slaRuleRoutes = Router();

slaRuleRoutes.post('/', requireRole('ADMIN'), slaController.createSlaRule);
slaRuleRoutes.get('/', slaController.listSlaRules);

slaRuleRoutes.post('/check', requireRole('ADMIN'), slaController.checkBreaches);

slaRuleRoutes.get('/:id', slaController.getSlaRule);
slaRuleRoutes.put('/:id', requireRole('ADMIN'), slaController.updateSlaRule);
slaRuleRoutes.delete('/:id', requireRole('ADMIN'), slaController.deleteSlaRule);

export const slaBreachRoutes = Router();

slaBreachRoutes.get('/', slaController.listSlaBreaches);
slaBreachRoutes.patch('/:id/resolve', requireRole('ADMIN'), slaController.resolveBreach);
