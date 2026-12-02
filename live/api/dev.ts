// POST /api/dev — developer accounts and app submissions.
// Mirrors the space version's developer actions: registerDeveloper,
// loginDeveloper, requestPasswordReset, logout, getMyApps, submitApp,
// submitNewVersion.
//
// Upload flow (replaces base64-in-action-args, which Vercel's request body
// limit cannot carry for a 25 MB APK):
//   1. prepareUpload  → server checks the session, picks storage paths
//      under apps/<developerId>/<stamp>/ and returns signed upload URLs.
//   2. The browser PUTs the APK / icon / screenshots straight to Supabase
//      Storage with those URLs.
//   3. submitApp / submitNewVersion → the server verifies the uploaded
//      objects (existence, 25 MB cap, "PK" header) and only then writes
//      the database rows. New apps and new versions always land as
//      "pending" until the admin approves them.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { ApiError, handleActions, type ActionMap } from "./_lib/http.js";
import { hashPassword, verifyPassword } from "./_lib/auth.js";
import {
  CATEGORIES,
  MAX_APK_BYTES,
  createSession,
  deleteSession,
  getAppRow,
  hasApkHeader,
  listFolder,
  nowIso,
  removeObjects,
  requireDeveloper,
  statObject,
  type DeveloperRow,
} from "./_lib/core.js";
import { APKS_BUCKET, IMAGES_BUCKET, publicUrl, sb } from "./_lib/supabase.js";

function parse<S extends z.ZodTypeAny>(schema: S, args: unknown): z.infer<S> {
  const result = schema.safeParse(args);
  if (!result.success) {
    throw new ApiError("তথ্যগুলো ঠিকমতো পাঠানো হয়নি — আবার চেষ্টা করুন");
  }
  return result.data;
}

const tokenField = z.string().min(1).max(100);
const PACKAGE_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const STAMP_RE = /^[a-z0-9]{8,40}$/;

function imageExt(fileName: string, fallback: string): string {
  const m = /\.(png|jpe?g|webp|gif)$/i.exec(fileName.trim());
  if (!m) return fallback;
  const ext = (m[1] ?? "png").toLowerCase();
  return ext === "jpeg" ? ".jpg" : `.${ext}`;
}

interface VerifiedUpload {
  apkPath: string;
  apkSize: number;
  iconPath: string | null;
  screenshotPaths: string[];
}

/**
 * Verifies what prepareUpload let the browser upload into
 * apps/<devId>/<stamp>/ and returns the object paths to store in the DB.
 * Throws (after cleaning up) when anything is missing or invalid.
 */
async function verifyUpload(
  devId: number,
  stamp: string,
  apkFileName: string,
): Promise<VerifiedUpload> {
  const folder = `apps/${devId}/${stamp}`;
  const apkPath = `${folder}/app.apk`;
  const fail = async (message: string): Promise<never> => {
    await removeObjects(APKS_BUCKET, [apkPath]);
    const imgs = await listFolder(IMAGES_BUCKET, folder);
    await removeObjects(
      IMAGES_BUCKET,
      imgs.map((o) => `${folder}/${o.name}`),
    );
    throw new ApiError(message);
  };

  if (!apkFileName.toLowerCase().endsWith(".apk")) {
    return fail("APK ফাইলই আপলোড করতে হবে (.apk)");
  }
  const apkStat = await statObject(APKS_BUCKET, apkPath);
  if (!apkStat || apkStat.size === 0) {
    return fail("APK আপলোড পাওয়া যায়নি — আবার চেষ্টা করুন");
  }
  if (apkStat.size > MAX_APK_BYTES) {
    return fail("APK সর্বোচ্চ 25 MB হতে পারবে");
  }
  if (!(await hasApkHeader(APKS_BUCKET, apkPath))) {
    return fail("এটি সঠিক APK ফাইল মনে হচ্ছে না");
  }

  const imgs = await listFolder(IMAGES_BUCKET, folder);
  const icon = imgs.find((o) => o.name.startsWith("icon"));
  const shots = imgs
    .filter((o) => o.name.startsWith("shot-"))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 3);

  return {
    apkPath,
    apkSize: apkStat.size,
    iconPath: icon ? `${folder}/${icon.name}` : null,
    screenshotPaths: shots.map((s) => `${folder}/${s.name}`),
  };
}

const actions: ActionMap = {
  async registerDeveloper(rawArgs) {
    const args = parse(
      z.object({
        name: z.string().trim().min(2).max(80),
        email: z.string().trim().email().max(120),
        password: z.string().min(6).max(100),
      }),
      rawArgs,
    );
    const email = args.email.toLowerCase();
    const { data: existing } = await sb()
      .from("developers")
      .select("id")
      .eq("email", email)
      .limit(1);
    if ((existing ?? []).length > 0) {
      throw new ApiError("এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট আছে — লগইন করুন");
    }
    const { data: inserted, error } = await sb()
      .from("developers")
      .insert({
        name: args.name,
        email,
        password_hash: await hashPassword(args.password),
      })
      .select("id")
      .limit(1);
    if (error) throw new ApiError("অ্যাকাউন্ট তৈরি হয়নি, আবার চেষ্টা করুন", 500);
    const row = (inserted ?? [])[0] as { id: number } | undefined;
    if (!row) throw new ApiError("অ্যাকাউন্ট তৈরি হয়নি, আবার চেষ্টা করুন", 500);
    const token = await createSession(row.id, false);
    return {
      token,
      developer: { id: row.id, name: args.name, email },
    };
  },

  async loginDeveloper(rawArgs) {
    const args = parse(
      z.object({
        email: z.string().trim().email().max(120),
        password: z.string().min(1).max(100),
      }),
      rawArgs,
    );
    const { data } = await sb()
      .from("developers")
      .select("*")
      .eq("email", args.email.toLowerCase())
      .limit(1);
    const dev = ((data ?? [])[0] as DeveloperRow | undefined) ?? null;
    if (!dev || !(await verifyPassword(args.password, dev.password_hash))) {
      throw new ApiError("ইমেইল বা পাসওয়ার্ড মেলেনি");
    }
    const token = await createSession(dev.id, false);
    return {
      token,
      developer: { id: dev.id, name: dev.name, email: dev.email },
    };
  },

  async requestPasswordReset(rawArgs) {
    const args = parse(
      z.object({ email: z.string().trim().email().max(120) }),
      rawArgs,
    );
    const email = args.email.toLowerCase();
    const { data } = await sb()
      .from("developers")
      .select("id")
      .eq("email", email)
      .limit(1);
    const dev = ((data ?? [])[0] as { id: number } | undefined) ?? null;
    if (!dev) {
      throw new ApiError("এই ইমেইলে কোনো Developer অ্যাকাউন্ট পাওয়া যায়নি");
    }
    // One open request per developer is enough — a second tap must not
    // pile up duplicates in the admin panel.
    const { data: open } = await sb()
      .from("password_reset_requests")
      .select("id")
      .eq("developer_id", dev.id)
      .eq("status", "open")
      .limit(1);
    if ((open ?? []).length > 0) return { ok: true as const };
    const { error } = await sb().from("password_reset_requests").insert({
      developer_id: dev.id,
      email,
      status: "open",
    });
    if (error) throw new ApiError("অনুরোধ পাঠানো যায়নি — আবার চেষ্টা করুন", 500);
    return { ok: true as const };
  },

  async logout(rawArgs) {
    const args = parse(z.object({ token: tokenField }), rawArgs);
    await deleteSession(args.token);
    return { ok: true as const };
  },

  async getMyApps(rawArgs) {
    const args = parse(z.object({ token: tokenField }), rawArgs);
    const dev = await requireDeveloper(args.token);
    const { data, error } = await sb()
      .from("apps")
      .select("*")
      .eq("developer_id", dev.id)
      .order("updated_at", { ascending: false });
    if (error) throw new ApiError("আপনার অ্যাপের তালিকা আনা যায়নি", 500);
    const apps = ((data ?? []) as Record<string, unknown>[]).map((app) => ({
      id: app.id as number,
      name: app.name as string,
      packageName: app.package_name as string,
      category: app.category as string,
      version: app.version as string,
      status: app.status as string,
      rejectReason: (app.reject_reason as string | null) ?? null,
      downloads: Number(app.downloads),
      sizeBytes: Number(app.size_bytes),
      iconUrl: app.icon_blob_key
        ? publicUrl(IMAGES_BUCKET, app.icon_blob_key as string)
        : null,
      updatedAt: app.updated_at as string,
    }));
    return { developer: dev, apps };
  },

  async prepareUpload(rawArgs) {
    const args = parse(
      z.object({
        token: tokenField,
        forAppId: z.number().int().positive().nullable().default(null),
        iconFileName: z.string().max(200).nullable().default(null),
        screenshotFileNames: z.array(z.string().max(200)).max(3).default([]),
      }),
      rawArgs,
    );
    const dev = await requireDeveloper(args.token);
    if (args.forAppId != null) {
      const app = await getAppRow(args.forAppId);
      if (!app || app.developer_id !== dev.id) {
        throw new ApiError("এই অ্যাপটি আপনার নয়");
      }
    }
    const stamp = `${Date.now().toString(36)}${randomBytes(4).toString("hex")}`;
    const folder = `apps/${dev.id}/${stamp}`;

    const sign = async (bucket: string, path: string): Promise<string> => {
      const { data, error } = await sb()
        .storage.from(bucket)
        .createSignedUploadUrl(path);
      if (error || !data) {
        throw new ApiError("আপলোডের অনুমতি তৈরি হয়নি — আবার চেষ্টা করুন", 500);
      }
      return data.signedUrl;
    };

    const apkUploadUrl = await sign(APKS_BUCKET, `${folder}/app.apk`);
    const iconUploadUrl = args.iconFileName
      ? await sign(IMAGES_BUCKET, `${folder}/icon${imageExt(args.iconFileName, ".png")}`)
      : null;
    const screenshotUploadUrls: string[] = [];
    for (let i = 0; i < args.screenshotFileNames.length; i++) {
      const fn = args.screenshotFileNames[i] ?? "";
      screenshotUploadUrls.push(
        await sign(IMAGES_BUCKET, `${folder}/shot-${i}${imageExt(fn, ".jpg")}`),
      );
    }
    return { stamp, apkUploadUrl, iconUploadUrl, screenshotUploadUrls };
  },

  async submitApp(rawArgs) {
    const args = parse(
      z.object({
        token: tokenField,
        stamp: z.string().regex(STAMP_RE),
        name: z.string().trim().min(2).max(80),
        packageName: z
          .string()
          .trim()
          .min(3)
          .max(120)
          .regex(PACKAGE_RE, "সঠিক package name দিন, যেমন com.example.myapp"),
        category: z.enum(CATEGORIES),
        description: z.string().trim().min(10).max(4000),
        version: z.string().trim().min(1).max(30),
        apkFileName: z.string().min(1).max(200),
      }),
      rawArgs,
    );
    const dev = await requireDeveloper(args.token);
    const up = await verifyUpload(dev.id, args.stamp, args.apkFileName);
    const { data: inserted, error } = await sb()
      .from("apps")
      .insert({
        developer_id: dev.id,
        name: args.name,
        package_name: args.packageName,
        category: args.category,
        description: args.description,
        version: args.version,
        apk_blob_key: up.apkPath,
        apk_file_name: args.apkFileName,
        size_bytes: up.apkSize,
        icon_blob_key: up.iconPath,
        status: "pending",
      })
      .select("id")
      .limit(1);
    const row = (inserted ?? [])[0] as { id: number } | undefined;
    if (error || !row) {
      await removeObjects(APKS_BUCKET, [up.apkPath]);
      await removeObjects(IMAGES_BUCKET, [
        ...(up.iconPath ? [up.iconPath] : []),
        ...up.screenshotPaths,
      ]);
      throw new ApiError("অ্যাপ জমা হয়নি, আবার চেষ্টা করুন", 500);
    }
    if (up.screenshotPaths.length > 0) {
      await sb()
        .from("screenshots")
        .insert(
          up.screenshotPaths.map((blobKey, i) => ({
            app_id: row.id,
            blob_key: blobKey,
            position: i,
          })),
        );
    }
    return { appId: row.id };
  },

  async submitNewVersion(rawArgs) {
    const args = parse(
      z.object({
        token: tokenField,
        stamp: z.string().regex(STAMP_RE),
        appId: z.number().int().positive(),
        version: z.string().trim().min(1).max(30),
        whatsNew: z.string().trim().max(1000).default(""),
        apkFileName: z.string().min(1).max(200),
      }),
      rawArgs,
    );
    const dev = await requireDeveloper(args.token);
    const app = await getAppRow(args.appId);
    if (!app || app.developer_id !== dev.id) {
      throw new ApiError("এই অ্যাপটি আপনার নয়");
    }
    const up = await verifyUpload(dev.id, args.stamp, args.apkFileName);
    const oldApkPath = app.apk_blob_key;
    const { error } = await sb()
      .from("apps")
      .update({
        version: args.version,
        whats_new: args.whatsNew || null,
        apk_blob_key: up.apkPath,
        apk_file_name: args.apkFileName,
        size_bytes: up.apkSize,
        status: "pending",
        reject_reason: null,
        updated_at: nowIso(),
      })
      .eq("id", app.id);
    if (error) {
      await removeObjects(APKS_BUCKET, [up.apkPath]);
      throw new ApiError("ভার্সন জমা হয়নি, আবার চেষ্টা করুন", 500);
    }
    await removeObjects(APKS_BUCKET, [oldApkPath]);
    return { ok: true as const };
  },
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  await handleActions(req, res, actions);
}
