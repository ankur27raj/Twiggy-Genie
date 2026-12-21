import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(__dirname, "..");
const repoRootDir = path.resolve(__dirname, "../../..");

// Load env files in precedence order without overwriting real environment variables (e.g. Render).
for (const envFile of [
  path.join(apiDir, ".env"),
  path.join(apiDir, ".env.local"),
  path.join(repoRootDir, ".env.local"),
  path.join(repoRootDir, ".env"),
]) {
  dotenv.config({ path: envFile, override: false });
}

const defaultDatasetDir = path.join(repoRootDir, "data/twiggy_genie_v1");

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1).optional(),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  LOGIN_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  EVAL_TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(24),
  CONFIRMATION_TTL_MINUTES: z.coerce.number().int().positive().default(10),
  SIM_ACCEPTED_AFTER_SEC: z.coerce.number().int().nonnegative().default(15),
  SIM_PREPARING_AFTER_SEC: z.coerce.number().int().nonnegative().default(45),
  SIM_OUT_FOR_DELIVERY_AFTER_SEC: z.coerce.number().int().nonnegative().default(120),
  SIM_DELIVERED_AFTER_SEC: z.coerce.number().int().nonnegative().default(210),
  DATASET_DIR: z.string().optional(),
});

const parsed = envSchema.parse(process.env);

export const config = {
  port: parsed.PORT,
  nodeEnv: parsed.NODE_ENV,
  databaseUrl: parsed.DATABASE_URL ?? "",
  corsOrigins: parsed.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  loginTokenTtlDays: parsed.LOGIN_TOKEN_TTL_DAYS,
  evalTokenTtlHours: parsed.EVAL_TOKEN_TTL_HOURS,
  confirmationTtlMinutes: parsed.CONFIRMATION_TTL_MINUTES,
  simTimingsSec: {
    acceptedAfter: parsed.SIM_ACCEPTED_AFTER_SEC,
    preparingAfter: parsed.SIM_PREPARING_AFTER_SEC,
    outForDeliveryAfter: parsed.SIM_OUT_FOR_DELIVERY_AFTER_SEC,
    deliveredAfter: parsed.SIM_DELIVERED_AFTER_SEC,
  },
  datasetDir: parsed.DATASET_DIR
    ? path.resolve(parsed.DATASET_DIR)
    : defaultDatasetDir,
} as const;

export function requireDatabaseUrl(): string {
  if (!config.databaseUrl) {
    throw new Error(
      "DATABASE_URL is not set. Add your Neon PostgreSQL connection string to apps/api/.env"
    );
  }
  return config.databaseUrl;
}
