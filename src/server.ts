import "dotenv/config";
import type { PgBoss } from "pg-boss";
import { createApp } from "./app.js";
import { config } from "./config/index.js";
import { logger } from "./config/logger.config.js";
import prisma from "./config/prisma.js";
import { createBoss, registerSlaBreachJob } from "./jobs/index.js";

async function main() {
  await prisma.$connect();
  logger.info("database.connected");

  let boss: PgBoss;

  if (config.SLA_CRON_ENABLED) {
    boss = createBoss();
    await boss.start();
    logger.info("pgboss.started");
    await registerSlaBreachJob(boss);
  }

  const app = createApp();

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT }, "server.started");
  });

  function gracefulShutdown(signal: string) {
    logger.info({ signal }, "server.shutdown.initiated");
    server.close(async () => {
      if (boss) {
        await boss.stop({ graceful: true, timeout: 30000 });
        logger.info("pgboss.stopped");
      }
      await prisma.$disconnect();
      logger.info("server.shutdown.complete");
      process.exit(0);
    });
    setTimeout(() => {
      logger.error("server.shutdown.forced");
      process.exit(1);
    }, 35000).unref();
  }

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

main().catch((err) => {
  logger.fatal({ err }, "server.startup.failed");
  process.exit(1);
});
