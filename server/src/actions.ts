// Actions for the App Store.
//
// Three roles, all enforced server-side:
//   - Public visitor: browse/search approved apps, download APKs, rate, report.
//   - Developer: registers with email + password (salted SHA-256 hash),
//     uploads apps (APK + icon + screenshots as base64 -> ctx.blobs),
//     sees statuses/download counts, submits new versions. New submissions
//     and new versions always start as "pending".
//   - Admin (the store owner): a passcode created on first use of the admin
//     area (stored hashed in `settings`). Approves/rejects (with reason),
//     features, hides, restores, deletes apps, and resolves reports.
//
// Nothing reaches the storefront until the admin approves it.

import {
defineAction,
z,
type ActionsModule,
type Ctx,
type SpaceDb,
} from "@hatch/space-sdk";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import * as schema from "./schema";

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

const MAX_APK_BYTES = 25 * 1024 * 1024; // 25 MB MVP upload cap
const MAX_APK_B64 = Math.ceil((MAX_APK_BYTES * 4) / 3) + 1024;
const MAX_IMG_B64 = 3_000_000; // ~2.2 MB per icon/screenshot

// ---------- helpers ----------

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomSalt(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomSalt();
  return `${salt}:${await sha256Hex(`${salt}:${password}`)}`;
}

async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  return (await sha256Hex(`${salt}:${password}`)) === hash;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

type Db = SpaceDb<typeof schema>;

async function requireDeveloper(
  ctx: Ctx,
  token: string,
): Promise<{ id: number; name: string; email: string }> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token))
    .limit(1);
  const session = rows[0];
  if (!session || session.isAdmin !== 0 || session.developerId == null) {
    throw new Error("আগে Developer হিসেবে লগইন করুন");
  }
  const devs = await db
    .select()
    .from(schema.developers)
    .where(eq(schema.developers.id, session.developerId))
    .limit(1);
  const dev = devs[0];
  if (!dev) throw new Error("আগে Developer হিসেবে লগইন করুন");
  return { id: dev.id, name: dev.name, email: dev.email };
}

async function requireAdmin(ctx: Ctx, token: string): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token))
    .limit(1);
  const session = rows[0];
  if (!session || session.isAdmin !== 1) {
    throw new Error("Admin হিসেবে লগইন করুন");
  }
}

async function createSession(
  db: Db,
  developerId: number | null,
  isAdmin: number,
): Promise<string> {
  const token = randomToken();
  await db.insert(schema.sessions).values({
    token,
    developerId,
    isAdmin,
  });
  return token;
}

async function iconUrl(
  ctx: Ctx,
  iconBlobKey: string | null,
): Promise<string | null> {
  if (!iconBlobKey) return null;
  return ctx.blobs.getUrl(iconBlobKey);
}

const appCard = z.object({
  id: z.number(),
  name: z.string(),
  packageName: z.string(),
  category: z.string(),
  description: z.string(),
  version: z.string(),
  sizeBytes: z.number(),
  downloads: z.number(),
  featured: z.boolean(),
  ratingAvg: z.number(),
  ratingCount: z.number(),
  iconUrl: z.string().nullable(),
  developerName: z.string(),
  updatedAt: z.string(),
});

type AppRow = typeof schema.apps.$inferSelect;

async function toCard(
  ctx: Ctx,
  db: Db,
  app: AppRow,
): Promise<z.infer<typeof appCard>> {
  const devs = await db
    .select({ name: schema.developers.name })
    .from(schema.developers)
    .where(eq(schema.developers.id, app.developerId))
    .limit(1);
  return {
    id: app.id,
    name: app.name,
    packageName: app.packageName,
    category: app.category,
    description: app.description,
    version: app.version,
    sizeBytes: app.sizeBytes,
    downloads: app.downloads,
    featured: app.featured === 1,
    ratingAvg: app.ratingCount > 0 ? app.ratingSum / app.ratingCount : 0,
    ratingCount: app.ratingCount,
    iconUrl: await iconUrl(ctx, app.iconBlobKey),
    developerName: devs[0]?.name ?? "",
    updatedAt: app.updatedAt.toISOString(),
  };
}

const adminAppCard = appCard.extend({
  status: z.string(),
  rejectReason: z.string().nullable(),
  createdAt: z.string(),
});

const filePart = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(100),
  dataBase64: z.string().min(1),
});

// ---------- actions ----------

export const Actions = {
  listStoreApps: defineAction({
    description:
      "Lists approved apps for the public storefront, featured first, with optional search text and category filter.",
    request: z.object({
      query: z.string().max(100).default(""),
      category: z.string().max(40).default(""),
    }),
    response: z.object({
      apps: z.array(appCard),
      categories: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.apps)
        .where(eq(schema.apps.status, "approved"))
        .orderBy(desc(schema.apps.featured), desc(schema.apps.updatedAt));
      const q = args.query.trim().toLowerCase();
      const filtered = rows.filter((app) => {
        if (args.category && app.category !== args.category) return false;
        if (!q) return true;
        return (
          app.name.toLowerCase().includes(q) ||
          app.description.toLowerCase().includes(q) ||
          app.packageName.toLowerCase().includes(q)
        );
      });
      const apps: z.infer<typeof appCard>[] = [];
      for (const app of filtered) apps.push(await toCard(ctx, db, app));
      return { apps, categories: [...CATEGORIES] };
    },
  }),

  getAppDetail: defineAction({
    description:
      "Returns one approved app's full detail: description, screenshots, rating summary, and developer name.",
    request: z.object({ appId: z.number().int().positive() }),
    response: z.object({
      app: appCard,
      whatsNew: z.string().nullable(),
      screenshots: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.apps)
        .where(
          and(
            eq(schema.apps.id, args.appId),
            eq(schema.apps.status, "approved"),
          ),
        )
        .limit(1);
      const app = rows[0];
      if (!app) throw new Error("অ্যাপটি পাওয়া যায়নি");
      const shots = await db
        .select()
        .from(schema.screenshots)
        .where(eq(schema.screenshots.appId, app.id))
        .orderBy(asc(schema.screenshots.position));
      const urls: string[] = [];
      for (const s of shots) urls.push(await ctx.blobs.getUrl(s.blobKey));
      return {
        app: await toCard(ctx, db, app),
        whatsNew: app.whatsNew,
        screenshots: urls,
      };
    },
  }),

  getDownloadUrl: defineAction({
    description:
      "Counts one download of an approved app and returns the APK file URL and file name.",
    request: z.object({ appId: z.number().int().positive() }),
    response: z.object({ url: z.string(), fileName: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.apps)
        .where(
          and(
            eq(schema.apps.id, args.appId),
            eq(schema.apps.status, "approved"),
          ),
        )
        .limit(1);
      const app = rows[0];
      if (!app) throw new Error("অ্যাপটি পাওয়া যায়নি");
      await db
        .update(schema.apps)
        .set({ downloads: sql`${schema.apps.downloads} + 1` })
        .where(eq(schema.apps.id, app.id));
      ctx.invalidateQueries();
      const url = await ctx.blobs.getUrl(app.apkBlobKey);
      return { url, fileName: app.apkFileName };
    },
  }),

  rateApp: defineAction({
    description: "Adds an anonymous 1–5 star rating to an approved app.",
    request: z.object({
      appId: z.number().int().positive(),
      stars: z.number().int().min(1).max(5),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async (ctx, args): Promise<{ ok: true }> => {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.apps.id })
        .from(schema.apps)
        .where(
          and(
            eq(schema.apps.id, args.appId),
            eq(schema.apps.status, "approved"),
          ),
        )
        .limit(1);
      if (!rows[0]) throw new Error("অ্যাপটি পাওয়া যায়নি");
      await db.batch([
        db.insert(schema.ratings).values({ appId: args.appId, stars: args.stars }),
        db
          .update(schema.apps)
          .set({
            ratingSum: sql`${schema.apps.ratingSum} + ${args.stars}`,
            ratingCount: sql`${schema.apps.ratingCount} + 1`,
          })
          .where(eq(schema.apps.id, args.appId)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  reportApp: defineAction({
    description: "Files a report about an approved app for the admin to review.",
    request: z.object({
      appId: z.number().int().positive(),
      reason: z.string().trim().min(3).max(500),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async (ctx, args): Promise<{ ok: true }> => {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.apps.id })
        .from(schema.apps)
        .where(
          and(
            eq(schema.apps.id, args.appId),
            eq(schema.apps.status, "approved"),
          ),
        )
        .limit(1);
      if (!rows[0]) throw new Error("অ্যাপটি পাওয়া যায়নি");
      await db
        .insert(schema.reports)
        .values({ appId: args.appId, reason: args.reason });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // ----- developer accounts -----

  registerDeveloper: defineAction({
    description:
      "Creates a developer account with name, email, and password, and logs the new developer in.",
    request: z.object({
      name: z.string().trim().min(2).max(80),
      email: z.string().trim().email().max(120),
      password: z.string().min(6).max(100),
    }),
    response: z.object({
      token: z.string(),
      developer: z.object({
        id: z.number(),
        name: z.string(),
        email: z.string(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const email = args.email.toLowerCase();
      const existing = await db
        .select({ id: schema.developers.id })
        .from(schema.developers)
        .where(eq(schema.developers.email, email))
        .limit(1);
      if (existing[0]) {
        throw new Error("এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট আছে — লগইন করুন");
      }
      const inserted = await db
        .insert(schema.developers)
        .values({
          name: args.name,
          email,
          passwordHash: await hashPassword(args.password),
        })
        .returning({ id: schema.developers.id });
      const row = inserted[0];
      if (!row) throw new Error("অ্যাকাউন্ট তৈরি হয়নি, আবার চেষ্টা করুন");
      const token = await createSession(db, row.id, 0);
      ctx.invalidateQueries();
      return {
        token,
        developer: { id: row.id, name: args.name, email },
      };
    },
  }),

  loginDeveloper: defineAction({
    description: "Logs a developer in with email and password.",
    request: z.object({
      email: z.string().trim().email().max(120),
      password: z.string().min(1).max(100),
    }),
    response: z.object({
      token: z.string(),
      developer: z.object({
        id: z.number(),
        name: z.string(),
        email: z.string(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.developers)
        .where(eq(schema.developers.email, args.email.toLowerCase()))
        .limit(1);
      const dev = rows[0];
      if (!dev || !(await verifyPassword(args.password, dev.passwordHash))) {
        throw new Error("ইমেইল বা পাসওয়ার্ড মেলেনি");
      }
      const token = await createSession(db, dev.id, 0);
      return {
        token,
        developer: { id: dev.id, name: dev.name, email: dev.email },
      };
    },
  }),

  logout: defineAction({
    description: "Ends a developer or admin session.",
    request: z.object({ token: z.string().min(1).max(100) }),
    response: z.object({ ok: z.literal(true) }),
    handler: async (ctx, args): Promise<{ ok: true }> => {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.sessions)
        .where(eq(schema.sessions.token, args.token));
      return { ok: true };
    },
  }),

  getMyApps: defineAction({
    description:
      "Returns the logged-in developer's own apps with status, reject reason, and download counts.",
    request: z.object({ token: z.string().min(1).max(100) }),
    response: z.object({
      developer: z.object({
        id: z.number(),
        name: z.string(),
        email: z.string(),
      }),
      apps: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          packageName: z.string(),
          category: z.string(),
          version: z.string(),
          status: z.string(),
          rejectReason: z.string().nullable(),
          downloads: z.number(),
          sizeBytes: z.number(),
          iconUrl: z.string().nullable(),
          updatedAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const dev = await requireDeveloper(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.apps)
        .where(eq(schema.apps.developerId, dev.id))
        .orderBy(desc(schema.apps.updatedAt));
      const apps = [];
      for (const app of rows) {
        apps.push({
          id: app.id,
          name: app.name,
          packageName: app.packageName,
          category: app.category,
          version: app.version,
          status: app.status,
          rejectReason: app.rejectReason,
          downloads: app.downloads,
          sizeBytes: app.sizeBytes,
          iconUrl: await iconUrl(ctx, app.iconBlobKey),
          updatedAt: app.updatedAt.toISOString(),
        });
      }
      return { developer: dev, apps };
    },
  }),

  submitApp: defineAction({
    description:
      "Submits a new app (APK, icon, screenshots) from a logged-in developer; it starts as pending admin approval.",
    request: z.object({
      token: z.string().min(1).max(100),
      name: z.string().trim().min(2).max(80),
      packageName: z
        .string()
        .trim()
        .min(3)
        .max(120)
        .regex(/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/, "সঠিক package name দিন, যেমন com.example.myapp"),
      category: z.enum(CATEGORIES),
      description: z.string().trim().min(10).max(4000),
      version: z.string().trim().min(1).max(30),
      apk: filePart.extend({ dataBase64: z.string().min(1).max(MAX_APK_B64) }),
      icon: filePart
        .extend({ dataBase64: z.string().min(1).max(MAX_IMG_B64) })
        .nullable()
        .default(null),
      screenshots: z
        .array(filePart.extend({ dataBase64: z.string().min(1).max(MAX_IMG_B64) }))
        .max(3)
        .default([]),
    }),
    response: z.object({ appId: z.number() }),
    async handler(ctx, args) {
      const dev = await requireDeveloper(ctx, args.token);
      const db = ctx.db<typeof schema>();
      if (!args.apk.fileName.toLowerCase().endsWith(".apk")) {
        throw new Error("APK ফাইলই আপলোড করতে হবে (.apk)");
      }
      const apkBytes = base64ToBytes(args.apk.dataBase64);
      if (apkBytes.length > MAX_APK_BYTES) {
        throw new Error("APK সর্বোচ্চ 25 MB হতে পারবে");
      }
      // First two bytes of a ZIP/APK are "PK".
      if (apkBytes[0] !== 0x50 || apkBytes[1] !== 0x4b) {
        throw new Error("এটি সঠিক APK ফাইল মনে হচ্ছে না");
      }
      const stamp = Date.now();
      const apkKey = `apps/${dev.id}/${stamp}/app.apk`;
      await ctx.blobs.put(apkKey, apkBytes, {
        contentType: "application/vnd.android.package-archive",
      });
      let iconKey: string | null = null;
      if (args.icon) {
        iconKey = `apps/${dev.id}/${stamp}/icon`;
        await ctx.blobs.put(iconKey, base64ToBytes(args.icon.dataBase64), {
          contentType: args.icon.mimeType,
        });
      }
      const inserted = await db
        .insert(schema.apps)
        .values({
          developerId: dev.id,
          name: args.name,
          packageName: args.packageName,
          category: args.category,
          description: args.description,
          version: args.version,
          apkBlobKey: apkKey,
          apkFileName: args.apk.fileName,
          sizeBytes: apkBytes.length,
          iconBlobKey: iconKey,
          status: "pending",
        })
        .returning({ id: schema.apps.id });
      const row = inserted[0];
      if (!row) throw new Error("অ্যাপ জমা হয়নি, আবার চেষ্টা করুন");
      for (let i = 0; i < args.screenshots.length; i++) {
        const shot = args.screenshots[i];
        if (!shot) continue;
        const key = `apps/${dev.id}/${stamp}/shot-${i}`;
        await ctx.blobs.put(key, base64ToBytes(shot.dataBase64), {
          contentType: shot.mimeType,
        });
        await db.insert(schema.screenshots).values({
          appId: row.id,
          blobKey: key,
          position: i,
        });
      }
      ctx.invalidateQueries();
      return { appId: row.id };
    },
  }),

  submitNewVersion: defineAction({
    description:
      "Submits a new APK version for the developer's own app (package name must match); it goes back to pending approval.",
    request: z.object({
      token: z.string().min(1).max(100),
      appId: z.number().int().positive(),
      version: z.string().trim().min(1).max(30),
      whatsNew: z.string().trim().max(1000).default(""),
      apk: filePart.extend({ dataBase64: z.string().min(1).max(MAX_APK_B64) }),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async (ctx, args): Promise<{ ok: true }> => {
      const dev = await requireDeveloper(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.apps)
        .where(eq(schema.apps.id, args.appId))
        .limit(1);
      const app = rows[0];
      if (!app || app.developerId !== dev.id) {
        throw new Error("এই অ্যাপটি আপনার নয়");
      }
      if (!args.apk.fileName.toLowerCase().endsWith(".apk")) {
        throw new Error("APK ফাইলই আপলোড করতে হবে (.apk)");
      }
      const apkBytes = base64ToBytes(args.apk.dataBase64);
      if (apkBytes.length > MAX_APK_BYTES) {
        throw new Error("APK সর্বোচ্চ 25 MB হতে পারবে");
      }
      if (apkBytes[0] !== 0x50 || apkBytes[1] !== 0x4b) {
        throw new Error("এটি সঠিক APK ফাইল মনে হচ্ছে না");
      }
      const apkKey = `apps/${dev.id}/${Date.now()}/app.apk`;
      await ctx.blobs.put(apkKey, apkBytes, {
        contentType: "application/vnd.android.package-archive",
      });
      await ctx.blobs.delete(app.apkBlobKey);
      await db
        .update(schema.apps)
        .set({
          version: args.version,
          whatsNew: args.whatsNew || null,
          apkBlobKey: apkKey,
          apkFileName: args.apk.fileName,
          sizeBytes: apkBytes.length,
          status: "pending",
          rejectReason: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.apps.id, app.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // ----- admin -----

  getAdminState: defineAction({
    description: "Reports whether the admin passcode has been created yet.",
    request: z.object({}),
    response: z.object({ passcodeSet: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.key, "admin_passcode_hash"))
        .limit(1);
      return { passcodeSet: rows.length > 0 };
    },
  }),

  setupAdmin: defineAction({
    description:
      "Creates the admin passcode on first use and logs the admin in; fails if a passcode already exists.",
    request: z.object({ passcode: z.string().min(6).max(100) }),
    response: z.object({ token: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.key, "admin_passcode_hash"))
        .limit(1);
      if (rows[0]) throw new Error("Admin passcode আগেই তৈরি করা আছে — লগইন করুন");
      await db.insert(schema.settings).values({
        key: "admin_passcode_hash",
        value: await hashPassword(args.passcode),
      });
      const token = await createSession(db, null, 1);
      ctx.invalidateQueries();
      return { token };
    },
  }),

  loginAdmin: defineAction({
    description: "Logs the store admin in with the admin passcode.",
    request: z.object({ passcode: z.string().min(1).max(100) }),
    response: z.object({ token: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.key, "admin_passcode_hash"))
        .limit(1);
      const stored = rows[0];
      if (!stored) throw new Error("আগে Admin passcode তৈরি করুন");
      if (!(await verifyPassword(args.passcode, stored.value))) {
        throw new Error("Passcode মেলেনি");
      }
      const token = await createSession(db, null, 1);
      return { token };
    },
  }),

  changeAdminPasscode: defineAction({
    description: "Changes the admin passcode after verifying the current one.",
    request: z.object({
      token: z.string().min(1).max(100),
      currentPasscode: z.string().min(1).max(100),
      newPasscode: z.string().min(6).max(100),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async (ctx, args): Promise<{ ok: true }> => {
      await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.key, "admin_passcode_hash"))
        .limit(1);
      const stored = rows[0];
      if (!stored || !(await verifyPassword(args.currentPasscode, stored.value))) {
        throw new Error("বর্তমান passcode মেলেনি");
      }
      await db
        .update(schema.settings)
        .set({ value: await hashPassword(args.newPasscode) })
        .where(eq(schema.settings.key, "admin_passcode_hash"));
      return { ok: true };
    },
  }),

  getAdminPanel: defineAction({
    description:
      "Returns the admin panel data: pending review queue, all apps, and open reports.",
    request: z.object({ token: z.string().min(1).max(100) }),
    response: z.object({
      pending: z.array(adminAppCard),
      allApps: z.array(adminAppCard),
      reports: z.array(
        z.object({
          id: z.number(),
          appId: z.number(),
          appName: z.string(),
          reason: z.string(),
          createdAt: z.string(),
        }),
      ),
      counts: z.object({
        developers: z.number(),
        approved: z.number(),
        pending: z.number(),
        totalDownloads: z.number(),
      }),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const all = await db
        .select()
        .from(schema.apps)
        .orderBy(desc(schema.apps.updatedAt));
      const pending: z.infer<typeof adminAppCard>[] = [];
      const allApps: z.infer<typeof adminAppCard>[] = [];
      let totalDownloads = 0;
      for (const app of all) {
        const card = await toCard(ctx, db, app);
        const full = {
          ...card,
          status: app.status,
          rejectReason: app.rejectReason,
          createdAt: app.createdAt.toISOString(),
        };
        allApps.push(full);
        if (app.status === "pending") pending.push(full);
        totalDownloads += app.downloads;
      }
      pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const reportRows = await db
        .select()
        .from(schema.reports)
        .where(eq(schema.reports.status, "open"))
        .orderBy(desc(schema.reports.createdAt));
      const reports = [];
      for (const r of reportRows) {
        const appRows = await db
          .select({ name: schema.apps.name })
          .from(schema.apps)
          .where(eq(schema.apps.id, r.appId))
          .limit(1);
        reports.push({
          id: r.id,
          appId: r.appId,
          appName: appRows[0]?.name ?? "(মুছে ফেলা হয়েছে)",
          reason: r.reason,
          createdAt: r.createdAt.toISOString(),
        });
      }
      const devCount = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.developers);
      return {
        pending,
        allApps,
        reports,
        counts: {
          developers: devCount[0]?.n ?? 0,
          approved: all.filter((a) => a.status === "approved").length,
          pending: pending.length,
          totalDownloads,
        },
      };
    },
  }),

  reviewApp: defineAction({
    description:
      "Admin decision on an app: approve, reject with a reason, toggle featured, hide, restore, or delete it.",
    request: z.object({
      token: z.string().min(1).max(100),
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
    response: z.object({ ok: z.literal(true) }),
    handler: async (ctx, args): Promise<{ ok: true }> => {
      await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.apps)
        .where(eq(schema.apps.id, args.appId))
        .limit(1);
      const app = rows[0];
      if (!app) throw new Error("অ্যাপটি পাওয়া যায়নি");
      if (args.decision === "delete") {
        const shots = await db
          .select()
          .from(schema.screenshots)
          .where(eq(schema.screenshots.appId, app.id));
        await ctx.blobs.delete(app.apkBlobKey);
        if (app.iconBlobKey) await ctx.blobs.delete(app.iconBlobKey);
        for (const s of shots) await ctx.blobs.delete(s.blobKey);
        await db.batch([
          db.delete(schema.screenshots).where(eq(schema.screenshots.appId, app.id)),
          db.delete(schema.ratings).where(eq(schema.ratings.appId, app.id)),
          db.delete(schema.reports).where(eq(schema.reports.appId, app.id)),
          db.delete(schema.apps).where(eq(schema.apps.id, app.id)),
        ]);
      } else if (args.decision === "approve") {
        await db
          .update(schema.apps)
          .set({ status: "approved", rejectReason: null, updatedAt: new Date() })
          .where(eq(schema.apps.id, app.id));
      } else if (args.decision === "reject") {
        if (!args.reason) throw new Error("বাতিলের কারণ লিখুন");
        await db
          .update(schema.apps)
          .set({
            status: "rejected",
            rejectReason: args.reason,
            updatedAt: new Date(),
          })
          .where(eq(schema.apps.id, app.id));
      } else if (args.decision === "feature") {
        await db
          .update(schema.apps)
          .set({ featured: 1 })
          .where(eq(schema.apps.id, app.id));
      } else if (args.decision === "unfeature") {
        await db
          .update(schema.apps)
          .set({ featured: 0 })
          .where(eq(schema.apps.id, app.id));
      } else if (args.decision === "hide") {
        await db
          .update(schema.apps)
          .set({ status: "hidden", updatedAt: new Date() })
          .where(eq(schema.apps.id, app.id));
      } else {
        await db
          .update(schema.apps)
          .set({ status: "approved", updatedAt: new Date() })
          .where(eq(schema.apps.id, app.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  resolveReport: defineAction({
    description: "Marks a user report as resolved in the admin panel.",
    request: z.object({
      token: z.string().min(1).max(100),
      reportId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async (ctx, args): Promise<{ ok: true }> => {
      await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.reports)
        .set({ status: "resolved" })
        .where(eq(schema.reports.id, args.reportId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
