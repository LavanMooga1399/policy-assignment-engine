import { createHash } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { AppError } from "../services/errors.js";

export type LogFn = (entry: Record<string, unknown>) => void;

export const jsonLogger: LogFn = (entry) => process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`);

/** One structured log line per request, tagged with the request id (also returned as X-Request-Id). */
export function requestLog(log: LogFn): MiddlewareHandler {
  return async (c, next) => {
    const id = c.req.header("x-request-id") ?? crypto.randomUUID();
    c.set("requestId" as never, id as never);
    const started = performance.now();
    await next();
    c.header("x-request-id", id);
    log({
      level: c.res.status >= 500 ? "error" : "info",
      msg: "request",
      requestId: id,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Math.round((performance.now() - started) * 10) / 10,
      actor: c.req.header("x-actor") ?? "admin",
    });
  };
}

interface Stored {
  bodyHash: string;
  status: number;
  body: unknown;
}

/**
 * Makes writes safe to retry: a repeated request with the same Idempotency-Key returns the first
 * response instead of applying the change twice. Reusing a key with a different body is a 409.
 * In-memory and unbounded in the prototype; production stores keys in the database with a TTL.
 */
export function idempotency(): MiddlewareHandler {
  const seen = new Map<string, Stored>();
  return async (c, next) => {
    const key = c.req.header("idempotency-key");
    if (!key || c.req.method === "GET" || c.req.path.endsWith("/preview")) return next();
    const raw = await c.req.raw.clone().text();
    const bodyHash = createHash("sha256").update(raw).digest("hex");
    const id = `${c.req.method} ${c.req.path} ${key}`;
    const hit = seen.get(id);
    if (hit) {
      if (hit.bodyHash !== bodyHash) {
        throw new AppError(409, "idempotency_mismatch", "This Idempotency-Key was already used with a different request body");
      }
      c.header("idempotent-replay", "true");
      return c.json(hit.body, hit.status as ContentfulStatusCode);
    }
    await next();
    if (c.res.status < 300) seen.set(id, { bodyHash, status: c.res.status, body: await c.res.clone().json() });
  };
}
