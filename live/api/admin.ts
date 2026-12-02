// POST /api/admin — the store owner's passcode area.
// Mirrors the space version's admin actions: getAdminState, setupAdmin,
// loginAdmin, logout, getAdminPanel, reviewApp, resolveReport,
// changeAdminPasscode. The passcode is created on first use and stored
// hashed in the settings table; every panel action re-checks the session.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { z } from "zod";
import { ApiError, handleActions, type ActionMap } from "./_lib/http.js";
import { hashPassword, verifyPassword } from "./_lib/auth.js";
import {
  createSession,
  deleteAppFiles,
  deleteSession,
  developerNames,
  getAdminPasscodeHash,
  getAppRow,
  nowIso,
  requireAdmin,
  setAdminPasscodeHash,
  toCard,
  type AppRow,
} from "./_lib/core.js";
import { sb } from "./_lib/supabase.js";

function parse<S extends z.ZodTypeAny>(schema: S, args: unknown): z.infer<S> {
  const result = schema.safeParse(args);
  if (!result.success) {
    throw new ApiError("তথ্যগুলো ঠিকমতো পাঠানো হয়নি — আবার চেষ্টা করুন");
  }
  return result.data;
}

const tokenField = z.string().min(1).max(100);

const actions: ActionMap = {
  async getAdminState() {
    return { passcodeSet: (await getAdminPasscodeHash()) !== null };
  },

  async setupAdmin(rawArgs) {
    const args = parse(
      z.object({ passcode: z.string().min(6).max(100) }),
      rawArgs,
    );
    if ((await getAdminPasscodeHash()) !== null) {
      throw new ApiError("Admin passcode আগেই তৈরি করা আছে — লগইন করুন");
    }
    await setAdminPasscodeHash(await hashPassword(args.passcode));
    const token = await createSession(null, true);
    return { token };
  },

  async loginAdmin(rawArgs) {
    const args = parse(
      z.object({ passcode: z.string().min(1).max(100) }),
      rawArgs,
    );
    const stored = await getAdminPasscodeHash();
    if (stored === null) throw new ApiError("আগে Admin passcode তৈরি করুন");
    if (!(await verifyPassword(args.passcode, stored))) {
      throw new ApiError("Passcode মেলেনি");
    }
    const token = await createSession(null, true);
    return { token };
  },

  async logout(rawArgs) {
    const args = parse(z.object({ token: tokenField }), rawArgs);
    await deleteSession(args.token);
    return { ok: true as const };
  },

  async changeAdminPasscode(rawArgs) {
    const args = parse(
      z.object({
        token: tokenField,
        currentPasscode: z.string().min(1).max(100),
        newPasscode: z.string().min(6).max(100),
      }),
      rawArgs,
    );
    await requireAdmin(args.token);
    const stored = await getAdminPasscodeHash();
    if (stored === null || !(await verifyPassword(args.currentPasscode, stored))) {
      throw new ApiError("বর্তমান passcode মেলেনি");
    }
    await setAdminPasscodeHash(await hashPassword(args.newPasscode));
    return { ok: true as const };
  },

  async getAdminPanel(rawArgs) {
    const args = parse(z.object({ token: tokenField }), rawArgs);
    await requireAdmin(args.token);

    const { data: appData, error } = await sb()
      .from("apps")
      .select("*")
      .order("updated_at", { ascending: false });
    if (error) throw new ApiError("প্যানেলের তথ্য আনা যায়নি", 500);
    const all = (appData ?? []) as AppRow[];
    const names = await developerNames(all);

    const toAdminCard = (app: AppRow) => ({
      ...toCard(app, names.get(app.developer_id) ?? ""),
      status: app.status as string,
      rejectReason: app.reject_reason,
      createdAt: app.created_at,
    });
    const allApps = all.map(toAdminCard);
    const pending = all
      .filter((a) => a.status === "pending")
      .map(toAdminCard)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const totalDownloads = all.reduce((sum, a) => sum + Number(a.downloads), 0);

    const { data: reportData } = await sb()
      .from("reports")
      .select("*")
      .eq("status", "open")
      .order("created_at", { ascending: false });
    const reportRows = (reportData ?? []) as {
      id: number;
      app_id: number;
      reason: string;
      created_at: string;
    }[];
    const nameById = new Map(all.map((a) => [a.id, a.name]));
    const missingIds = reportRows
      .map((r) => r.app_id)
      .filter((id) => !nameById.has(id));
    if (missingIds.length > 0) {
      const { data: extra } = await sb()
        .from("apps")
        .select("id, name")
        .in("id", missingIds);
      for (const a of (extra ?? []) as { id: number; name: string }[]) {
        nameById.set(a.id, a.name);
      }
    }
    const reports = reportRows.map((r) => ({
      id: r.id,
      appId: r.app_id,
      appName: nameById.get(r.app_id) ?? "(মুছে ফেলা হয়েছে)",
      reason: r.reason,
      createdAt: r.created_at,
    }));

    const { count: devCount } = await sb()
      .from("developers")
      .select("id", { count: "exact", head: true });

    return {
      pending,
      allApps,
      reports,
      counts: {
        developers: devCount ?? 0,
        approved: all.filter((a) => a.status === "approved").length,
        pending: pending.length,
        totalDownloads,
      },
    };
  },

  async reviewApp(rawArgs) {
    const args = parse(
      z.object({
        token: tokenField,
        appId: z.number().int().positive(),
        decision: z.enum([
          "approve",
          "reject",
          "feature",
          "unfeature",
          "hide",
          "restore",
          "delete",
        ]),
        reason: z.string().trim().max(500).default(""),
      }),
      rawArgs,
    );
    await requireAdmin(args.token);
    const app = await getAppRow(args.appId);
    if (!app) throw new ApiError("অ্যাপটি পাওয়া যায়নি");

    if (args.decision === "delete") {
      await deleteAppFiles(app);
      // screenshots / ratings / reports rows go away via ON DELETE CASCADE.
      const { error } = await sb().from("apps").delete().eq("id", app.id);
      if (error) throw new ApiError("অ্যাপ মোছা যায়নি — আবার চেষ্টা করুন", 500);
      return { ok: true as const };
    }

    const patch: Record<string, unknown> = {};
    if (args.decision === "approve") {
      patch.status = "approved";
      patch.reject_reason = null;
      patch.updated_at = nowIso();
    } else if (args.decision === "reject") {
      if (!args.reason) throw new ApiError("বাতিলের কারণ লিখুন");
      patch.status = "rejected";
      patch.reject_reason = args.reason;
      patch.updated_at = nowIso();
    } else if (args.decision === "feature") {
      patch.featured = true;
    } else if (args.decision === "unfeature") {
      patch.featured = false;
    } else if (args.decision === "hide") {
      patch.status = "hidden";
      patch.updated_at = nowIso();
    } else {
      // restore
      patch.status = "approved";
      patch.updated_at = nowIso();
    }
    const { error } = await sb().from("apps").update(patch).eq("id", app.id);
    if (error) throw new ApiError("পরিবর্তন করা যায়নি — আবার চেষ্টা করুন", 500);
    return { ok: true as const };
  },

  async resolveReport(rawArgs) {
    const args = parse(
      z.object({
        token: tokenField,
        reportId: z.number().int().positive(),
      }),
      rawArgs,
    );
    await requireAdmin(args.token);
    const { error } = await sb()
      .from("reports")
      .update({ status: "resolved" })
      .eq("id", args.reportId);
    if (error) throw new ApiError("রিপোর্ট হালনাগাদ করা যায়নি", 500);
    return { ok: true as const };
  },
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  await handleActions(req, res, actions);
}
