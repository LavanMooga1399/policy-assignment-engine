import { Hono } from "hono";
import { createApi } from "./api/app.js";
import { jsonLogger, type LogFn } from "./api/middleware.js";
import { PolicyEngine, systemClock, type Clock } from "./services/engine.js";
import { Queries } from "./services/queries.js";
import { seedStore } from "./store/seed.js";

export interface AppOptions {
  clock?: Clock;
  log?: LogFn;
}

/** Wires store → engine/queries → API. Seeds sample data and builds every timeline up front. */
export function buildApp({ clock = systemClock, log = () => {} }: AppOptions = {}) {
  const store = seedStore();
  const engine = new PolicyEngine(store, clock);
  engine.reconcileAll("seed");
  const queries = new Queries(store);
  const today = () => clock.now().slice(0, 10);
  const app = new Hono();
  app.route("/api", createApi({ engine, queries, store, today, log }));
  // Unknown /api routes answer in the API's JSON error format (sub-app notFound handlers don't apply once mounted).
  app.all("/api/*", (c) => c.json({ error: { code: "not_found", message: `No route for ${c.req.method} ${c.req.path}` } }, 404));
  return { app, engine, queries, store };
}

export { jsonLogger };
