import type { Express } from "express";
import { authMiddleware } from "./middleware/auth.middleware.js";
import { tenantMiddleware } from "./middleware/tenant.middleware.js";
import { idempotencyMiddleware } from "./middleware/idempotency.middleware.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { tenantRoutes } from "./modules/tenants/tenants.routes.js";
import { workflowRoutes } from "./modules/workflows/workflows.routes.js";
import { itemRoutes } from "./modules/items/items.routes.js";
import {
  approvalRequestRoutes,
  approvalDelegationRoutes,
} from "./modules/approvals/approvals.routes.js";
import { auditRoutes } from "./modules/audit/audit.routes.js";
import { slaRuleRoutes, slaBreachRoutes } from "./modules/sla/sla.routes.js";

export function registerRoutes(app: Express) {
  app.use("/api/auth", authRoutes);
  app.use("/api/tenants", authMiddleware, idempotencyMiddleware, tenantRoutes);
  app.use(
    "/api/workflows",
    authMiddleware,
    tenantMiddleware(),
    idempotencyMiddleware,
    workflowRoutes,
  );
  app.use(
    "/api/items",
    authMiddleware,
    tenantMiddleware({ required: false }),
    idempotencyMiddleware,
    itemRoutes,
  );
  app.use(
    "/api/approval-requests",
    authMiddleware,
    tenantMiddleware(),
    idempotencyMiddleware,
    approvalRequestRoutes,
  );
  app.use(
    "/api/approval-delegations",
    authMiddleware,
    tenantMiddleware(),
    idempotencyMiddleware,
    approvalDelegationRoutes,
  );
  app.use("/api/audit-logs", authMiddleware, tenantMiddleware(), auditRoutes);
  app.use(
    "/api/sla-rules",
    authMiddleware,
    tenantMiddleware(),
    idempotencyMiddleware,
    slaRuleRoutes,
  );
  app.use(
    "/api/sla-breaches",
    authMiddleware,
    tenantMiddleware(),
    idempotencyMiddleware,
    slaBreachRoutes,
  );
}
