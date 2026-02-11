import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { UnauthorizedError } from '../shared/errors.js';
import { JwtPayloadSchema } from '../shared/schemas.js';

export function authMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or invalid Authorization header');
  }

  const token = authHeader.slice(7);
  try {
    const raw = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
    const payload = JwtPayloadSchema.parse(raw);
    if (payload.type !== 'access') {
      throw new UnauthorizedError('Invalid or expired token');
    }
    req.user = payload;
    next();
  } catch {
    throw new UnauthorizedError('Invalid or expired token');
  }
}
