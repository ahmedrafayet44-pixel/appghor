// Tiny HTTP plumbing shared by the three API functions (/api/store,
// /api/dev, /api/admin). Each one accepts POST { action, args } and answers
// with the action's JSON result, or { error: "বাংলা বার্তা" } — the same
// contract the space version's action bridge exposed to the client.

import type { VercelRequest, VercelResponse } from "@vercel/node";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

async function readBody(req: VercelRequest): Promise<Record<string, unknown>> {
  const body = (req as { body?: unknown }).body;
  if (body && typeof body === "object") return body as Record<string, unknown>;
  if (typeof body === "string" && body.length > 0) {
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer | string>) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export type ActionMap = Record<string, (args: never) => Promise<unknown>>;

export async function handleActions(
  req: VercelRequest,
  res: VercelResponse,
  actions: ActionMap,
): Promise<void> {
  try {
    if (req.method !== "POST") {
      throw new ApiError("শুধু POST অনুরোধ চলবে", 405);
    }
    const body = await readBody(req);
    const action = typeof body.action === "string" ? body.action : "";
    const fn = actions[action];
    if (!fn) throw new ApiError("অজানা অনুরোধ", 404);
    const args = (body.args ?? {}) as never;
    const result = await fn(args);
    res.status(200).json(result);
  } catch (err) {
    if (err instanceof ApiError) {
      res.status(err.status).json({ error: err.message });
    } else {
      console.error(err);
      res.status(500).json({ error: "সার্ভারে সমস্যা হয়েছে — আবার চেষ্টা করুন" });
    }
  }
}
