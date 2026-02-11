import { z } from 'zod';

export const IdParamSchema = z.object({
  id: z.uuid({ error: 'Invalid ID format' }),
});

export const ItemIdParamSchema = z.object({
  itemId: z.uuid({ error: 'Invalid item ID format' }),
});

export const UserIdParamSchema = z.object({
  userId: z.uuid({ error: 'Invalid user ID format' }),
});

export const ItemAuditLogsQuerySchema = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const JwtPayloadSchema = z.object({
  sub: z.uuid(),
  email: z.email(),
  type: z.enum(['access', 'refresh']),
  iat: z.number(),
  exp: z.number(),
});
