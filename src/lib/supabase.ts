import { createClient } from "@supabase/supabase-js";
import { env } from "./env.js";

// Server-only privileged client. If credentials are not configured, the bot
// continues to run with in-memory purchase history and logs no secrets.
export const supabase = env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    })
  : null;
