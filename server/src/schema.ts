// Drizzle schema for the App Store.
//
// Tables:
//   developers  — developer accounts (email + salted password hash)
//   sessions    — login sessions for developers and the admin
//   settings    — key/value store (holds the admin passcode hash)
//   apps        — submitted apps; status gates storefront visibility
//   screenshots — up to 3 screenshot blob keys per app
//   ratings     — anonymous 1–5 star ratings for approved apps
//   reports     — user reports the admin reviews

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const developers = sqliteTable("developers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  developerId: integer("developer_id"),
  isAdmin: integer("is_admin").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const apps = sqliteTable("apps", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  developerId: integer("developer_id").notNull(),
  name: text("name").notNull(),
  packageName: text("package_name").notNull(),
  category: text("category").notNull(),
  description: text("description").notNull(),
  version: text("version").notNull(),
  whatsNew: text("whats_new"),
  apkBlobKey: text("apk_blob_key").notNull(),
  apkFileName: text("apk_file_name").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  iconBlobKey: text("icon_blob_key"),
  status: text("status", {
    enum: ["pending", "approved", "rejected", "hidden"],
  })
    .notNull()
    .default("pending"),
  rejectReason: text("reject_reason"),
  featured: integer("featured").notNull().default(0),
  downloads: integer("downloads").notNull().default(0),
  ratingSum: real("rating_sum").notNull().default(0),
  ratingCount: integer("rating_count").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const screenshots = sqliteTable("screenshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  appId: integer("app_id").notNull(),
  blobKey: text("blob_key").notNull(),
  position: integer("position").notNull().default(0),
});

export const ratings = sqliteTable("ratings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  appId: integer("app_id").notNull(),
  stars: integer("stars").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const reports = sqliteTable("reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  appId: integer("app_id").notNull(),
  reason: text("reason").notNull(),
  status: text("status", { enum: ["open", "resolved"] })
    .notNull()
    .default("open"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
