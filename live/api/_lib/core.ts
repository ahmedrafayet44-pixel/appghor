// Shared business logic for the AppGhor API — the live counterpart of the
// space version's server/src/actions.ts helpers.
//
// Three roles, all enforced here on the server:
//   - Public visitor: browse/search approved apps, download, rate, report.
//   - Developer: email + password account, uploads apps, submits versions.
//   - Admin: a passcode the owner creates on first use (hashed in settings).
// Nothing reaches the storefront until the admin approves it.

import { ApiError } from "./http.js";
import { randomToken } from "./auth.js";
import { APKS_BUCKET, IMAGES_BUCKET, publicUrl, sb } from "./supabase.js";

export const CATEGORIES = [
  "Games",
  "Tools",
  "Health",
  "Islamic",
  "Education",
  "Entertainment",
  "Productivity",
  "Social",
  "Other",
] as const;

export const MAX_APK_BYTES = 25 * 1024 * 1024; // 25 MB upload cap (same as space version)

export const ADMIN_PASSCODE_KEY = "admin_passcode_hash";

// ---------- row shapes (mirror supabase/schema.sql) ----------

export interface DeveloperRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  created_at: string;
}

export interface SessionRow {
  token: string;
  developer_id: number | null;
  is_admin: boolean;
  created_at: string;
}

export interface AppRow {
  id: number;
  developer_id: number;
  name: string;
  package_name: string;
  category: string;
  description: string;
  version: string;
  whats_new: string | null;
  apk_blob_key: string;
  apk_file_name: string;
  size_bytes: number;
  icon_blob_key: string | null;
  status: "pending" | "approved" | "rejected" | "hidden";
  reject_reason: string | null;
  featured: boolean;
  downloads: number;
  rating_sum: number;
  rating_count: number;
  created_at: string;
  updated_at: string;
}

export interface AppCard {
  id: number;
  name: string;
  packageName: string;
  category: string;
  description: string;
  version: string;
  sizeBytes: number;
  downloads: number;
  featured: boolean;
  ratingAvg: number;
  ratingCount: number;
  iconUrl: string | null;
  developerName: string;
  updatedAt: string;
}

export function toCard(app: AppRow, developerName: string): AppCard {
  return {
    id: app.id,
    name: app.name,
    packageName: app.package_name,
    category: app.category,
    description: app.description,
    version: app.version,
    sizeBytes: Number(app.size_bytes),
    downloads: Number(app.downloads),
    featured: app.featured,
    ratingAvg: app.rating_count > 0 ? app.rating_sum / app.rating_count : 0,
    ratingCount: Number(app.rating_count),
    iconUrl: app.icon_blob_key ? publicUrl(IMAGES_BUCKET, app.icon_blob_key) : null,
    developerName,
    updatedAt: app.updated_at,
  };
}

/** Batch-load developer names for a set of apps (avoids N+1 queries). */
export async function developerNames(apps: AppRow[]): Promise<Map<number, string>> {
  const ids = [...new Set(apps.map((a) => a.developer_id))];
  const map = new Map<number, string>();
  if (ids.length === 0) return map;
  const { data, error } = await sb()
    .from("developers")
    .select("id, name")
    .in("id", ids);
  if (error) throw new ApiError("তথ্য আনা যায়নি — আবার চেষ্টা করুন", 500);
  for (const d of (data ?? []) as { id: number; name: string }[]) {
    map.set(d.id, d.name);
  }
  return map;
}

export async function getAppRow(appId: number): Promise<AppRow | null> {
  const { data, error } = await sb()
    .from("apps")
    .select("*")
    .eq("id", appId)
    .limit(1);
  if (error) throw new ApiError("তথ্য আনা যায়নি — আবার চেষ্টা করুন", 500);
  return ((data ?? [])[0] as AppRow | undefined) ?? null;
}

export async function getApprovedAppRow(appId: number): Promise<AppRow> {
  const app = await getAppRow(appId);
  if (!app || app.status !== "approved") {
    throw new ApiError("অ্যাপটি পাওয়া যায়নি");
  }
  return app;
}

// ---------- sessions ----------

export async function createSession(
  developerId: number | null,
  isAdmin: boolean,
): Promise<string> {
  const token = randomToken();
  const { error } = await sb().from("sessions").insert({
    token,
    developer_id: developerId,
    is_admin: isAdmin,
  });
  if (error) throw new ApiError("লগইন করা যায়নি — আবার চেষ্টা করুন", 500);
  return token;
}

export async function deleteSession(token: string): Promise<void> {
  await sb().from("sessions").delete().eq("token", token);
}

async function getSession(token: string): Promise<SessionRow | null> {
  if (!token) return null;
  const { data, error } = await sb()
    .from("sessions")
    .select("*")
    .eq("token", token)
    .limit(1);
  if (error) return null;
  return ((data ?? [])[0] as SessionRow | undefined) ?? null;
}

export async function requireDeveloper(
  token: string,
): Promise<{ id: number; name: string; email: string }> {
  const session = await getSession(token);
  if (!session || session.is_admin || session.developer_id == null) {
    throw new ApiError("আগে Developer হিসেবে লগইন করুন", 401);
  }
  const { data, error } = await sb()
    .from("developers")
    .select("*")
    .eq("id", session.developer_id)
    .limit(1);
  const dev = ((data ?? [])[0] as DeveloperRow | undefined) ?? null;
  if (error || !dev) throw new ApiError("আগে Developer হিসেবে লগইন করুন", 401);
  return { id: dev.id, name: dev.name, email: dev.email };
}

export async function requireAdmin(token: string): Promise<void> {
  const session = await getSession(token);
  if (!session || !session.is_admin) {
    throw new ApiError("Admin হিসেবে লগইন করুন", 401);
  }
}

export async function getAdminPasscodeHash(): Promise<string | null> {
  const { data, error } = await sb()
    .from("settings")
    .select("value")
    .eq("key", ADMIN_PASSCODE_KEY)
    .limit(1);
  if (error) throw new ApiError("তথ্য আনা যায়নি — আবার চেষ্টা করুন", 500);
  return ((data ?? [])[0] as { value: string } | undefined)?.value ?? null;
}

export async function setAdminPasscodeHash(hash: string): Promise<void> {
  const { error } = await sb()
    .from("settings")
    .upsert({ key: ADMIN_PASSCODE_KEY, value: hash }, { onConflict: "key" });
  if (error) throw new ApiError("সংরক্ষণ করা যায়নি — আবার চেষ্টা করুন", 500);
}

// ---------- storage helpers ----------

export interface StoredObject {
  name: string;
  size: number;
}

/** Lists one folder of a bucket; returns [] when the folder does not exist. */
export async function listFolder(
  bucket: string,
  folder: string,
): Promise<StoredObject[]> {
  const { data, error } = await sb().storage.from(bucket).list(folder, {
    limit: 100,
  });
  if (error || !data) return [];
  return data
    .filter((o) => o.id !== null)
    .map((o) => ({
      name: o.name,
      size: Number(
        (o.metadata as { size?: number } | null)?.size ?? 0,
      ),
    }));
}

export async function statObject(
  bucket: string,
  path: string,
): Promise<StoredObject | null> {
  const slash = path.lastIndexOf("/");
  const folder = path.slice(0, slash);
  const name = path.slice(slash + 1);
  const items = await listFolder(bucket, folder);
  return items.find((o) => o.name === name) ?? null;
}

/** True when the stored object's first two bytes are "PK" (ZIP/APK header). */
export async function hasApkHeader(bucket: string, path: string): Promise<boolean> {
  try {
    const res = await fetch(publicUrl(bucket, path), {
      headers: { Range: "bytes=0-1" },
    });
    if (!res.ok && res.status !== 206) return false;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
  } catch {
    return false;
  }
}

/** Best-effort removal of objects; never throws. */
export async function removeObjects(bucket: string, paths: string[]): Promise<void> {
  const clean = paths.filter((p) => p.length > 0);
  if (clean.length === 0) return;
  try {
    await sb().storage.from(bucket).remove(clean);
  } catch {
    // Cleanup failure must not fail the caller's main operation.
  }
}

/** Deletes every stored file that belongs to an app (APK + icon + screenshots). */
export async function deleteAppFiles(app: AppRow): Promise<void> {
  const { data } = await sb()
    .from("screenshots")
    .select("blob_key")
    .eq("app_id", app.id);
  const shotKeys = ((data ?? []) as { blob_key: string }[]).map((s) => s.blob_key);
  await removeObjects(APKS_BUCKET, [app.apk_blob_key]);
  await removeObjects(IMAGES_BUCKET, [
    ...(app.icon_blob_key ? [app.icon_blob_key] : []),
    ...shotKeys,
  ]);
}

export function nowIso(): string {
  return new Date().toISOString();
}
