// Password hashing and session tokens.
//
// The space version used a salted SHA-256 hash (WebCrypto). This live build
// upgrades to scrypt from node:crypto — still dependency-free, but a real
// password KDF. Stored format: "scrypt:<salt-hex>:<hash-hex>". The database
// starts empty on the new Supabase project, so no old hashes need to verify.

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keylen: number,
) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt, 64);
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = parts[1] ?? "";
  const hashHex = parts[2] ?? "";
  const derived = await scryptAsync(password, salt, 64);
  const expected = Buffer.from(hashHex, "hex");
  return expected.length === derived.length && timingSafeEqual(expected, derived);
}

export function randomToken(): string {
  return randomBytes(24).toString("hex");
}
