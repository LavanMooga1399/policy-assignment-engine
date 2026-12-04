import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { buildApp, jsonLogger } from "./app.js";

const port = Number(process.env.PORT ?? 3000);
const quiet = process.env.LOG_LEVEL === "silent";
const { app } = buildApp({ log: quiet ? () => {} : jsonLogger });

// The admin app (web/) is built into web/dist by `npm run build:web`; unknown paths fall back to
// index.html so client-side routes work on refresh.
const dist = "./web/dist";
if (!existsSync(`${dist}/index.html`)) {
  console.warn("Admin UI not built. Run `npm run build:web` (npm start does this for you).");
}
app.use("/*", serveStatic({ root: dist }));
app.get("*", serveStatic({ path: `${dist}/index.html` }));

const server = serve({ fetch: app.fetch, port }, () => {
  console.log(`Policy assignment engine running on http://localhost:${port}`);
  console.log(`  Admin UI: http://localhost:${port}/`);
  console.log(`  API:      http://localhost:${port}/api/health`);
});

// Finish in-flight requests on Ctrl-C / container stop.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
