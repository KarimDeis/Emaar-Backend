import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { pinoHttp } from "pino-http";
import { config } from "./config/index.js";
import { logger } from "./config/logger.config.js";
import prisma from "./config/prisma.js";
import { requestIdMiddleware } from "./middleware/request-id.middleware.js";
import { errorHandler } from "./middleware/error-handler.js";
import { registerRoutes } from "./routes.js";

export function createApp() {
  const app = express();

  if (config.TRUST_PROXY) {
    app.set("trust proxy", config.TRUST_PROXY);
  }

  app.use(helmet());
  app.use(
    cors({
      origin: config.CORS_ORIGINS,
      credentials: config.CORS_ORIGINS !== true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(requestIdMiddleware);
  //I have to put the type as unknown becayse of Express 5 and pino-http compatibility
  app.use(
    pinoHttp({
      logger,
      autoLogging: {
        ignore: (req: Request) => (req as any).originalUrl === "/health",
      },
      genReqId: (req: Request) => (req as any).requestId,
      customSuccessMessage: (req: any, res: any) =>
        `${req.method} ${req.originalUrl} ${res.statusCode}`,
      customErrorMessage: (req: any, res: any) =>
        `${req.method} ${req.originalUrl} ${res.statusCode}`,
      customProps: (req: any) => ({
        requestId: req.requestId,
        tenantId: req.tenantContext?.tenantId,
      }),
      serializers: {
        req(req: any) {
          return {
            method: req.method,
            url: req.url,
            remoteAddress: req.remoteAddress,
          };
        },
        res(res: any) {
          return {
            statusCode: res.statusCode,
          };
        },
      },
    }) as unknown as express.RequestHandler,
  );

  app.get("/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "degraded", database: "unreachable" });
    }
  });

  app.use(
    "/api",
    rateLimit({
      windowMs: 60 * 1000,
      limit: 100,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: {
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests, please try again later",
        },
      },
    }),
  );

  registerRoutes(app);

  app.use(errorHandler);

  return app;
}
