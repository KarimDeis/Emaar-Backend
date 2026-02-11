import type { PgBoss } from "pg-boss";
import { config } from "../config/index.js";
import { logger } from "../config/logger.config.js";
import { SYSTEM_ACTOR_ID } from "../shared/constants.js";
import { findAllTenantIds } from "../modules/tenants/tenants.repository.js";
import { checkAllBreaches } from "../modules/sla/sla.service.js";

const DISPATCH_QUEUE = "sla-breach-check";
const TENANT_QUEUE = "sla-breach-tenant";
const TENANT_CONCURRENCY = 5;

export async function registerSlaBreachJob(boss: PgBoss): Promise<void> {
  // Dispatcher queue — cron-triggered, fans out per-tenant jobs
  await boss.createQueue(DISPATCH_QUEUE);
  await boss.schedule(DISPATCH_QUEUE, config.SLA_CRON_SCHEDULE);

  // Worker queue — processes one tenant per job, with retries
  await boss.createQueue(TENANT_QUEUE, {
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: true,
  });

  // ── Dispatcher: discover tenants → enqueue child jobs ──
  await boss.work(DISPATCH_QUEUE, async (jobs) => {
    const jobId = jobs[0]?.id ?? "unknown";
    const tenantIds = await findAllTenantIds();

    await boss.insert(
      TENANT_QUEUE,
      tenantIds.map((tenantId) => ({
        data: { tenantId },
        singletonKey: tenantId, // prevent duplicate in-flight jobs per tenant
      })),
    );

    logger.info(
      { jobId, tenantCount: tenantIds.length },
      "sla.breach_job.dispatched",
    );
  });

  // ── Worker: process a single tenant ──
  await boss.work(
    TENANT_QUEUE,
    { localConcurrency: TENANT_CONCURRENCY },
    async (jobs) => {
      const job = jobs[0];
      const { tenantId } = job.data as { tenantId: string };
      const start = Date.now();

      try {
        const result = await checkAllBreaches(tenantId, SYSTEM_ACTOR_ID);
        logger.info(
          {
            tenantId,
            breachesDetected: result.breachesDetected,
            durationMs: Date.now() - start,
          },
          "sla.breach_tenant.completed",
        );
      } catch (err) {
        logger.error(
          { err, tenantId, durationMs: Date.now() - start },
          "sla.breach_tenant.failed",
        );
        throw err; // re-throw so pg-boss marks as failed and retries
      }
    },
  );

  logger.info(
    { schedule: config.SLA_CRON_SCHEDULE },
    "sla.breach_job.scheduled",
  );
}
