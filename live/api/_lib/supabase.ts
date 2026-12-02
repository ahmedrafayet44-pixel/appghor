// Supabase client for the Vercel API functions.
//
// Only the SERVICE ROLE key is used, and only here on the server. It never
// reaches the browser: all public/developer/admin traffic goes through
// these functions, and the database has row-level security switched on with
// no public policies (see supabase/schema.sql).

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "./http.js";

export const APKS_BUCKET = "apks";
export const IMAGES_BUCKET = "images";

let cached: SupabaseClient | null = null;

export function sb(): SupabaseClient {
  if (cached) return cached;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new ApiError(
      "সার্ভারের সেটআপ অসম্পূর্ণ — SUPABASE_URL ও SUPABASE_SERVICE_ROLE_KEY দিতে হবে",
      500,
    );
  }
  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}

/** Public URL of an object in a public bucket (apks / images). */
export function publicUrl(bucket: string, path: string): string {
  return sb().storage.from(bucket).getPublicUrl(path).data.publicUrl;
}
