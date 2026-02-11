import { Request, Response, NextFunction } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { z } from "zod";
import { AppError } from "../shared/errors.js";
import { logger } from "../config/logger.config.js";

export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
    return;
  }

  if (err instanceof z.ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Validation failed",
        details: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      res.status(409).json({
        error: {
          code: "CONFLICT",
          message: "A record with this data already exists",
        },
      });
      return;
    }
    if (err.code === "P2025") {
      res.status(404).json({
        error: { code: "NOT_FOUND", message: "Record not found" },
      });
      return;
    }
  }

  // Handle Express built-in errors
  if (
    "status" in err &&
    typeof (err as any).status === "number" &&
    (err as any).status < 500
  ) {
    const status = (err as any).status as number;
    res.status(status).json({
      error: { code: "BAD_REQUEST", message: err.message },
    });
    return;
  }

  logger.error(
    { err, requestId: req.requestId, method: req.method, url: req.originalUrl },
    "request.unhandled_error",
  );
  res.status(500).json({
    error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" },
  });
}
