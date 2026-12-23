import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.string().trim().min(1).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  CORS_ORIGINS: z.string().optional().transform((value) => value?.split(",").map((origin) => origin.trim()).filter(Boolean) ?? []),
  DEMO_DELIVERY_DELAY_MS: z.coerce.number().int().min(250).max(60000).default(2000),
  GEMINI_API_KEY: z.preprocess((value) => typeof value === "string" && value.trim() === "" ? undefined : value, z.string().min(1).optional()),
  GEMINI_MODERATION_MODEL: z.string().trim().min(1).default("gemini-2.5-flash"),
  AI_MODERATION_TIMEOUT_MS: z.coerce.number().int().min(250).max(15000).default(3000),
  AI_COMMENTARY_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  AI_COMMENTARY_POLL_MS: z.coerce.number().int().min(250).max(30000).default(1000),
  AI_COMMENTARY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(3),
  JWT_SECRET: z.string().min(32),
  DATABASE_URL: z.string().url(),
  DIRECT_URL: z.string().url(),
}).superRefine((values, context) => {
  for (const origin of values.CORS_ORIGINS) {
    try {
      const parsed = new URL(origin);
      if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.origin !== origin) {
        context.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "must contain origins only, without paths or trailing slashes" });
      }
    } catch {
      context.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "must contain valid HTTP(S) origins" });
    }
  }
  if (values.NODE_ENV === "production" && values.CORS_ORIGINS.length === 0) {
    context.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "is required in production" });
  }
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
  const fields = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
  throw new Error(`Invalid server environment configuration: ${fields}`);
}

export const env = result.data;
