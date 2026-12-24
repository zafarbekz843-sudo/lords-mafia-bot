import { z } from "zod";

const schema = z.object({
  BOT_TOKEN: z.string().min(1),
  BOT_USERNAME: z.string().min(1),
  WEBHOOK_SECRET: z.string().min(16),
  PUBLIC_URL: z.string().url().optional().or(z.literal("")),
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(10000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  ADMIN_TELEGRAM_IDS: z.string().default(""),
  NEWS_CHANNEL_USERNAME: z.string().default("")
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  throw new Error("Required environment variables are missing. See .env.example.");
}

export const env = parsed.data;
