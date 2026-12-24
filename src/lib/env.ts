import { z } from "zod";

const schema = z.object({
  BOT_TOKEN: z.string().default(""),
  BOT_USERNAME: z.string().default(""),
  WEBHOOK_SECRET: z.string().min(16).default("lords-club-local-webhook-secret"),
  PUBLIC_URL: z.string().url().optional().or(z.literal("")),
  SUPABASE_URL: z.string().optional().default(""),
  SUPABASE_ANON_KEY: z.string().optional().default(""),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(""),
  PORT: z.coerce.number().int().positive().default(10000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  ADMIN_TELEGRAM_IDS: z.string().default(""),
  ADMIN_PANEL_PASSWORD: z.string().default(""),
  NEWS_CHANNEL_USERNAME: z.string().default("")
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  throw new Error("Invalid environment configuration.");
}
export const env = parsed.data;
