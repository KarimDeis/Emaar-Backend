import { z } from 'zod';
import { TenantRole } from '../generated/prisma/client.js';
import { JwtPayloadSchema } from './schemas.js';

export interface TenantContext {
  tenantId: string;
  userId: string;
  role: TenantRole;
}

export type JwtPayload = z.infer<typeof JwtPayloadSchema>;

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
      tenantContext?: TenantContext;
      requestId?: string;
      idempotencyKey?: string;
    }
  }
}
