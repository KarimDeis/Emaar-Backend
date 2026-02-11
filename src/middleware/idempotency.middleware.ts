import { Request, Response, NextFunction } from "express";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import stableStringify from "fast-json-stable-stringify";
import prisma from "../config/prisma.js";
import { logger } from "../config/logger.config.js";
import { ValidationError, ConflictError } from "../shared/errors.js";

const idempotencyKeySchema = z.uuid({
  error: "Idempotency-Key must be a valid UUID",
});

function hashBody(body: unknown): string {
  return createHash("sha256")
    .update(stableStringify(body ?? {}))
    .digest("hex");
}

export async function idempotencyMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (req.method !== "POST" && req.method !== "PUT") {
    return next();
  }
  const rawKey = req.headers["idempotency-key"] as string;
  if (!rawKey) {
    throw new ValidationError(
      "Idempotency-Key header is required for POST/PUT requests",
    );
  }

  const parsed = idempotencyKeySchema.safeParse(rawKey);
  if (!parsed.success) {
    throw new ValidationError("Idempotency-Key must be a valid UUID");
  }
  const idempotencyKey = parsed.data;

  const tenantId = req.tenantContext?.tenantId;
  if (!tenantId) {
    return next();
  }

  const bodyHash = hashBody(req.body);

  await prisma.$executeRaw`
    DELETE FROM idempotency_keys
    WHERE tenant_id = ${tenantId}::uuid
      AND key = ${idempotencyKey}
      AND method = ${req.method}
      AND path = ${req.originalUrl}
      AND expires_at < NOW()
  `;

  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24h
  const inserted = await prisma.$queryRaw<Array<{ id: string }>>`
    INSERT INTO idempotency_keys (id, tenant_id, key, method, path, request_body_hash, status_code, response_body, expires_at, created_at)
    VALUES (${randomUUID()}::uuid, ${tenantId}::uuid, ${idempotencyKey}, ${req.method}, ${req.originalUrl}, ${bodyHash}, 0, '{}'::jsonb, ${expiresAt}, NOW())
    ON CONFLICT (tenant_id, key, method, path) DO NOTHING
    RETURNING id
  `;

  if (inserted.length === 0) {
    const existing = await prisma.idempotencyKey.findFirst({
      where: {
        tenantId,
        key: idempotencyKey,
        method: req.method,
        path: req.originalUrl,
      },
    });

    if (!existing) {
      throw new ConflictError(
        "Idempotency key conflict - please retry the request",
      );
    }

    if (existing.requestBodyHash && existing.requestBodyHash !== bodyHash) {
      res.status(422).json({
        error: {
          code: "IDEMPOTENCY_BODY_MISMATCH",
          message:
            "This idempotency key was already used with a different request body",
        },
      });
      return;
    }

    if (existing.statusCode === 0) {
      res.status(409).json({
        error: {
          code: "REQUEST_IN_PROGRESS",
          message:
            "A request with this idempotency key is still being processed",
        },
      });
      return;
    }

    res.status(existing.statusCode).json(existing.responseBody);
    return;
  }

  req.idempotencyKey = idempotencyKey;

  const originalJson = res.json.bind(res);
  res.json = function (body: any) {
    const statusCode = res.statusCode;

    originalJson(body);

    if (statusCode >= 500) {
      // Don't cache 5xx
      prisma.idempotencyKey
        .deleteMany({
          where: {
            tenantId,
            key: idempotencyKey,
            method: req.method,
            path: req.originalUrl,
          },
        })
        .catch((err: unknown) =>
          logger.error({ err, idempotencyKey }, "idempotency.cleanup_failed"),
        );
    } else {
      prisma.idempotencyKey
        .updateMany({
          where: {
            tenantId,
            key: idempotencyKey,
            method: req.method,
            path: req.originalUrl,
          },
          data: { statusCode, responseBody: body },
        })
        .catch((err: unknown) =>
          logger.error({ err, idempotencyKey }, "idempotency.cache_failed"),
        );
    }
    return res;
  };

  next();
}
