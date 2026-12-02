// POST /api/admin — the store owner's passcode area.
// Mirrors the space version's admin actions: getAdminState, setupAdmin,
// loginAdmin, logout, getAdminPanel, reviewApp, resolveReport,
// changeAdminPasscode, resetDeveloperPassword, scanApp. The passcode is
// created on first use and stored hashed in the settings table; every
// panel action re-checks the session.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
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
import { APKS_BUCKET, IMAGES_BUCKET, publicUrl, sb } from "./_lib/supabase.js";

function parse<S extends z.ZodTypeAny>(schema: S, args: unknown): z.infer<S> {
  const result = schema.safeParse(args);
  if (!result.success) {
    throw new ApiError("তথ্যগুলো ঠিকমতো পাঠানো হয়নি — আবার চেষ্টা করুন");
  }
  return result.data;
}

const tokenField = z.string().min(1).max(100);

// ---------- APK scanning (scanApp) ----------
// No new dependencies: the ZIP central directory is read by hand, and
// the binary AndroidManifest.xml is decoded with a minimal AXML reader
// (string pool + start-element scan). Both parsers are defensive — any
// structural surprise degrades to empty results instead of throwing.

interface ZipEntry {
  name: string;
  method: number;
  compSize: number;
  localOffset: number;
}

function zipEntries(buf: Buffer): ZipEntry[] {
  // End Of Central Directory record: signature 0x06054b50, 22 bytes
  // plus an optional comment of up to 64 KB at the very end.
  let eocd = -1;
  const floor = Math.max(0, buf.length - 22 - 65536);
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    out.push({
      name: buf.toString("utf8", off + 46, off + 46 + nameLen),
      method: buf.readUInt16LE(off + 10),
      compSize: buf.readUInt32LE(off + 20),
      localOffset: buf.readUInt32LE(off + 42),
    });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function zipEntryData(buf: Buffer, entry: ZipEntry): Buffer | null {
  const off = entry.localOffset;
  if (off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) return null;
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const start = off + 30 + nameLen + extraLen;
  if (start + entry.compSize > buf.length) return null;
  const raw = buf.subarray(start, start + entry.compSize);
  if (entry.method === 0) return Buffer.from(raw);
  if (entry.method === 8) {
    try {
      return inflateRawSync(raw);
    } catch {
      return null;
    }
  }
  return null;
}

/** Decodes the string pool of an AXML document (chunk at `chunkStart`). */
function axmlStringPool(buf: Buffer, chunkStart: number, chunkSize: number): string[] {
  const stringCount = buf.readUInt32LE(chunkStart + 8);
  const flags = buf.readUInt32LE(chunkStart + 16);
  const stringsStart = buf.readUInt32LE(chunkStart + 20);
  const utf8 = (flags & 0x100) !== 0;
  const dataStart = chunkStart + stringsStart;
  const chunkEnd = chunkStart + chunkSize;
  const strings: string[] = [];
  for (let i = 0; i < stringCount; i++) {
    const offPos = chunkStart + 28 + i * 4;
    if (offPos + 4 > chunkEnd) {
      strings.push("");
      continue;
    }
    let p = dataStart + buf.readUInt32LE(offPos);
    if (utf8) {
      // Two length prefixes (UTF-16 length, then UTF-8 byte length),
      // each 1 byte, or 2 bytes when the high bit is set.
      for (let k = 0; k < 2; k++) {
        if (p >= chunkEnd) break;
        p += (buf[p]! & 0x80) !== 0 ? 2 : 1;
      }
      let end = p;
      while (end < chunkEnd && buf[end] !== 0) end++;
      strings.push(buf.toString("utf8", p, end));
    } else {
      if (p + 2 > chunkEnd) {
        strings.push("");
        continue;
      }
      let len = buf.readUInt16LE(p);
      p += 2;
      if ((len & 0x8000) !== 0) {
        if (p + 2 > chunkEnd) {
          strings.push("");
          continue;
        }
        len = ((len & 0x7fff) << 16) | buf.readUInt16LE(p);
        p += 2;
      }
      strings.push(buf.toString("utf16le", p, Math.min(p + len * 2, chunkEnd)));
    }
  }
  return strings;
}

/**
 * Extracts the android:name of every <uses-permission> /
 * <uses-permission-sdk-23> element from binary AndroidManifest.xml
 * bytes. Throws on structural problems; the caller degrades gracefully.
 */
function axmlPermissions(axml: Buffer): string[] {
  if (axml.length < 8 || axml.readUInt16LE(0) !== 0x0003) {
    throw new Error("not an AXML document");
  }
  let strings: string[] = [];
  const found = new Set<string>();
  let pos = 8; // skip the file header chunk
  while (pos + 8 <= axml.length) {
    const type = axml.readUInt16LE(pos);
    const size = axml.readUInt32LE(pos + 4);
    if (size < 8 || pos + size > axml.length) break;
    if (type === 0x0001) {
      strings = axmlStringPool(axml, pos, size);
    } else if (type === 0x0102 && strings.length > 0) {
      // Start element: chunk header (8) + lineNumber/comment (8) +
      // ns/name (8) + attributeStart/Size/Count + id/class/style idx.
      const nameIdx = axml.readUInt32LE(pos + 20);
      const elName = strings[nameIdx] ?? "";
      if (elName === "uses-permission" || elName === "uses-permission-sdk-23") {
        const attrStart = axml.readUInt16LE(pos + 24);
        const attrSize = axml.readUInt16LE(pos + 26);
        const attrCount = axml.readUInt16LE(pos + 28);
        for (let a = 0; a < attrCount; a++) {
          const ap = pos + 16 + attrStart + a * attrSize;
          if (ap + 20 > pos + size) break;
          const attrName = strings[axml.readUInt32LE(ap + 4)] ?? "";
          if (attrName !== "name") continue;
          const rawValue = axml.readUInt32LE(ap + 8);
          const dataType = axml[ap + 15];
          const data = axml.readUInt32LE(ap + 16);
          const value =
            rawValue !== 0xffffffff
              ? strings[rawValue]
              : dataType === 0x03
                ? strings[data]
                : undefined;
          if (value) found.add(value);
        }
      }
    }
    pos += size;
  }
  return [...found];
}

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

    // Screenshots for every app, so the admin can inspect exactly what
    // the developer submitted (icon already rides along in toCard).
    const shotsByApp = new Map<number, string[]>();
    if (all.length > 0) {
      const { data: shotData } = await sb()
        .from("screenshots")
        .select("app_id, blob_key")
        .in("app_id", all.map((a) => a.id))
        .order("position", { ascending: true });
      for (const s of (shotData ?? []) as { app_id: number; blob_key: string }[]) {
        const arr = shotsByApp.get(s.app_id) ?? [];
        arr.push(publicUrl(IMAGES_BUCKET, s.blob_key));
        shotsByApp.set(s.app_id, arr);
      }
    }

    const toAdminCard = (app: AppRow) => ({
      ...toCard(app, names.get(app.developer_id) ?? ""),
      status: app.status as string,
      rejectReason: app.reject_reason,
      createdAt: app.created_at,
      screenshots: shotsByApp.get(app.id) ?? [],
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

    // Open password-reset requests from developers (newest first), with
    // the developer's name joined in. If the table is not there yet (the
    // owner has not run add-password-reset.sql), the panel still loads
    // and simply shows no requests.
    const { data: resetData } = await sb()
      .from("password_reset_requests")
      .select("*")
      .eq("status", "open")
      .order("created_at", { ascending: false });
    const resetRows = (resetData ?? []) as {
      id: number;
      developer_id: number;
      email: string;
      created_at: string;
    }[];
    const resetNameById = new Map<number, string>();
    if (resetRows.length > 0) {
      const { data: devs } = await sb()
        .from("developers")
        .select("id, name")
        .in("id", [...new Set(resetRows.map((r) => r.developer_id))]);
      for (const d of (devs ?? []) as { id: number; name: string }[]) {
        resetNameById.set(d.id, d.name);
      }
    }
    const resetRequests = resetRows.map((r) => ({
      id: r.id,
      developerId: r.developer_id,
      developerName: resetNameById.get(r.developer_id) ?? "",
      email: r.email,
      createdAt: r.created_at,
    }));

    const { count: devCount } = await sb()
      .from("developers")
      .select("id", { count: "exact", head: true });

    return {
      pending,
      allApps,
      reports,
      resetRequests,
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

  async resetDeveloperPassword(rawArgs) {
    const args = parse(
      z.object({
        token: tokenField,
        requestId: z.number().int().positive(),
        newPassword: z.string().min(6).max(100),
      }),
      rawArgs,
    );
    await requireAdmin(args.token);
    const { data } = await sb()
      .from("password_reset_requests")
      .select("*")
      .eq("id", args.requestId)
      .limit(1);
    const req = ((data ?? [])[0] as
      | { id: number; developer_id: number; status: string }
      | undefined) ?? null;
    if (!req) throw new ApiError("অনুরোধটি পাওয়া যায়নি");
    const { error: pwError } = await sb()
      .from("developers")
      .update({ password_hash: await hashPassword(args.newPassword) })
      .eq("id", req.developer_id);
    if (pwError) throw new ApiError("পাসওয়ার্ড বদলানো যায়নি — আবার চেষ্টা করুন", 500);
    const { error } = await sb()
      .from("password_reset_requests")
      .update({ status: "resolved" })
      .eq("id", req.id);
    if (error) throw new ApiError("অনুরোধ হালনাগাদ করা যায়নি", 500);
    return { ok: true as const };
  },

  async scanApp(rawArgs) {
    const args = parse(
      z.object({
        token: tokenField,
        appId: z.number().int().positive(),
      }),
      rawArgs,
    );
    await requireAdmin(args.token);
    const app = await getAppRow(args.appId);
    if (!app) throw new ApiError("অ্যাপটি পাওয়া যায়নি");

    const { data: blob, error } = await sb()
      .storage.from(APKS_BUCKET)
      .download(app.apk_blob_key);
    if (error || !blob) throw new ApiError("APK ফাইলটি পড়া যায়নি", 500);
    const buf = Buffer.from(await blob.arrayBuffer());

    const sha256 = createHash("sha256").update(buf).digest("hex");
    const entries = zipEntries(buf);
    const dexCount = entries.filter((e) => /(^|\/)classes\d*\.dex$/.test(e.name)).length;
    const nativeLibs = [
      ...new Set(
        entries
          .map((e) => /^lib\/([^/]+)\//.exec(e.name)?.[1])
          .filter((x): x is string => typeof x === "string"),
      ),
    ].sort();

    let permissions: string[] = [];
    let parseNote: string | null = null;
    try {
      const manifestEntry = entries.find((e) => e.name === "AndroidManifest.xml");
      if (!manifestEntry) throw new Error("manifest entry missing");
      const manifestBytes = zipEntryData(buf, manifestEntry);
      if (!manifestBytes) throw new Error("manifest unreadable");
      permissions = axmlPermissions(manifestBytes).sort();
    } catch {
      permissions = [];
      parseNote = "ম্যানিফেস্ট পড়া যায়নি";
    }

    return {
      sha256,
      sizeBytes: buf.length,
      entryCount: entries.length,
      dexCount,
      nativeLibs,
      permissions,
      parseNote,
      vtUrl: `https://www.virustotal.com/gui/file/${sha256}`,
    };
  },
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  await handleActions(req, res, actions);
}
