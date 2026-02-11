import { Request, Response, NextFunction } from 'express';
import { TenantRole } from '../generated/prisma/client.js';
import { ForbiddenError } from '../shared/errors.js';

export function requireRole(...roles: TenantRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const tenantContext = req.tenantContext;
    if (!tenantContext) {
      throw new ForbiddenError('Tenant context not found');
    }

    if (!roles.includes(tenantContext.role)) {
      throw new ForbiddenError(`Requires one of roles: ${roles.join(', ')}`);
    }

    next();
  };
}
