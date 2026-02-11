import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import prisma from '../config/prisma.js';
import { ValidationError, ForbiddenError, UnauthorizedError } from '../shared/errors.js';

interface TenantMiddlewareOptions {
  required?: boolean;
}

export function tenantMiddleware(options: TenantMiddlewareOptions = {}) {
  const { required = true } = options;

  return async function (req: Request, _res: Response, next: NextFunction): Promise<void> {
    const headerTenantId = req.headers['x-tenant-id'] as string | undefined;
    const paramTenantId = req.params.tenantId as string | undefined;
    const rawTenantId = headerTenantId || paramTenantId;

    if (!rawTenantId) {
      if (!required) {
        return next();
      }
      throw new ValidationError('Tenant ID is required (via X-Tenant-ID header or URL parameter)');
    }

    const parsed = z.uuid({ error: 'Invalid Tenant ID format' }).safeParse(rawTenantId);
    if (!parsed.success) {
      throw new ValidationError('Invalid Tenant ID format - must be a valid UUID');
    }
    const tenantId = parsed.data;

    if (headerTenantId && paramTenantId && headerTenantId !== paramTenantId) {
      throw new ValidationError('X-Tenant-ID header and URL tenantId parameter must match');
    }

    const userId = req.user?.sub;
    if (!userId) {
      throw new UnauthorizedError('User not authenticated');
    }

    const membership = await prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
    });

    if (!membership) {
      throw new ForbiddenError('You are not a member of this tenant');
    }

    req.tenantContext = {
      tenantId,
      userId,
      role: membership.role,
    };

    next();
  };
}
