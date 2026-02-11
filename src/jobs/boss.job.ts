import { PgBoss } from "pg-boss";
import { config } from "../config/index.js";
import { logger } from "../config/logger.config.js";

let boss: PgBoss;

export function createBoss(): PgBoss {
  boss = new PgBoss({
    connectionString: config.DATABASE_URL,
    schema: "pgboss",
    max: 3,
    application_name: "emaar-backend",
  });

  boss.on("error", (err) => logger.error({ err }, "pgboss.error"));
  boss.on("warning", (warn) => logger.warn({ warn }, "pgboss.warning"));

  return boss;
}

export function getBoss(): PgBoss {
  if (!boss)
    throw new Error(
      "pg-boss not initialised, you should call createBoss() first",
    );
  return boss;
}
