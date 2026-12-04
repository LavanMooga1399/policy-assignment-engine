import { Hono } from "hono";
import { createApi } from "./api/app.js";
import { PolicyEngine, systemClock, type Clock } from "./services/engine.js";
import { seedStore } from "./store/seed.js";

/** Wires store → engine → API. Seeds sample data and builds every timeline up front. */
export function buildApp(clock: Clock = systemClock) {
  const store = seedStore();
  const engine = new PolicyEngine(store, clock);
  engine.reconcileAll("seed");
  const today = () => clock.now().slice(0, 10);
  const app = new Hono();
  app.route("/api", createApi(engine, store, today));
  return { app, engine, store };
}
