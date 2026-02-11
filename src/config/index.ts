import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string(),
  JWT_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_IN: z.string().default("7d"),
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  LOG_LEVEL: z.string().default("info"),
  CORS_ORIGINS: z
    .string()
    .default("*")
    .transform((v) => {
      if (v === "*") return true;
      return v.split(",").map((s) => s.trim());
    }),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(31).default(12),
  TRUST_PROXY: z
    .string()
    .default("0")
    .transform((v) => {
      if (v === "true") return true;
      if (v === "false") return false;
      const n = Number(v);
      return Number.isNaN(n) ? v : n;
    }),
  SLA_CRON_SCHEDULE: z.string().default("*/5 * * * *"),
  SLA_CRON_ENABLED: z
    .string()
    .default("true")
    .transform((v) => v === "true"),
});

type Env = z.infer<typeof envSchema>;

function loadConfig(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const output = JSON.stringify({
      level: "fatal",
      time: new Date().toISOString(),
      service: "emaar-backend",
      msg: "Invalid environment variables",
      errors: z.treeifyError(result.error),
    });
    process.stderr.write(output + "\n");
    process.exit(1);
  }
  return result.data;
}

export const config = loadConfig();
