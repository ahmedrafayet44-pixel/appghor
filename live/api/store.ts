// POST /api/store — public storefront operations.
// Mirrors the space version's public actions: listStoreApps, getAppDetail,
// getDownloadUrl, rateApp, reportApp. Only approved apps are ever visible.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { z } from "zod";
import { ApiError, handleActions, type ActionMap } from "./_lib/http.js";
import {
  CATEGORIES,
  developerNames,
  getApprovedAppRow,
  toCard,
  type AppRow,
} from "./_lib/core.js";
import { IMAGES_BUCKET, publicUrl, sb } from "./_lib/supabase.js";

function parse<S extends z.ZodTypeAny>(schema: S, args: unknown): z.infer<S> {
  const result = schema.safeParse(args);
  if (!result.success) {
    throw new ApiError("অনুরোধটি ঠিকমতো পাঠানো হয়নি — আবার চেষ্টা করুন");
  }
  return result.data;
}

const actions: ActionMap = {
  async listStoreApps(rawArgs) {
    const args = parse(
      z.object({
        query: z.string().max(100).default(""),
        category: z.string().max(40).default(""),
      }),
      rawArgs,
    );
    const { data, error } = await sb()
      .from("apps")
      .select("*")
      .eq("status", "approved")
      .order("featured", { ascending: false })
      .order("updated_at", { ascending: false });
    if (error) throw new ApiError("অ্যাপের তালিকা আনা যায়নি", 500);
    const rows = (data ?? []) as AppRow[];
    const q = args.query.trim().toLowerCase();
    const filtered = rows.filter((app) => {
      if (args.category && app.category !== args.category) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.package_name.toLowerCase().includes(q)
      );
    });
    const names = await developerNames(filtered);
    return {
      apps: filtered.map((app) => toCard(app, names.get(app.developer_id) ?? "")),
      categories: [...CATEGORIES],
    };
  },

  async getAppDetail(rawArgs) {
    const args = parse(
      z.object({ appId: z.number().int().positive() }),
      rawArgs,
    );
    const app = await getApprovedAppRow(args.appId);
    const { data: shots } = await sb()
      .from("screenshots")
      .select("blob_key")
      .eq("app_id", app.id)
      .order("position", { ascending: true });
    const names = await developerNames([app]);
    return {
      app: toCard(app, names.get(app.developer_id) ?? ""),
      whatsNew: app.whats_new,
      screenshots: ((shots ?? []) as { blob_key: string }[]).map((s) =>
        publicUrl(IMAGES_BUCKET, s.blob_key),
      ),
    };
  },

  async getDownloadUrl(rawArgs) {
    const args = parse(
      z.object({ appId: z.number().int().positive() }),
      rawArgs,
    );
    const app = await getApprovedAppRow(args.appId);
    const { error } = await sb().rpc("increment_downloads", {
      p_app_id: app.id,
    });
    if (error) throw new ApiError("ডাউনলোড গোনা যায়নি — আবার চেষ্টা করুন", 500);
    return {
      url: publicUrl("apks", app.apk_blob_key),
      fileName: app.apk_file_name,
    };
  },

  async rateApp(rawArgs) {
    const args = parse(
      z.object({
        appId: z.number().int().positive(),
        stars: z.number().int().min(1).max(5),
      }),
      rawArgs,
    );
    const app = await getApprovedAppRow(args.appId);
    const { error } = await sb().rpc("add_rating", {
      p_app_id: app.id,
      p_stars: args.stars,
    });
    if (error) throw new ApiError("রেটিং দেওয়া যায়নি — আবার চেষ্টা করুন", 500);
    return { ok: true as const };
  },

  async reportApp(rawArgs) {
    const args = parse(
      z.object({
        appId: z.number().int().positive(),
        reason: z.string().trim().min(3).max(500),
      }),
      rawArgs,
    );
    const app = await getApprovedAppRow(args.appId);
    const { error } = await sb()
      .from("reports")
      .insert({ app_id: app.id, reason: args.reason });
    if (error) throw new ApiError("রিপোর্ট পাঠানো যায়নি — আবার চেষ্টা করুন", 500);
    return { ok: true as const };
  },
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  await handleActions(req, res, actions);
}
