import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { buildApp } from "./app.js";

const port = Number(process.env.PORT ?? 3000);
const { app } = buildApp();
app.use("/*", serveStatic({ root: "./public" }));

serve({ fetch: app.fetch, port }, () => {
  console.log(`Policy assignment engine running on http://localhost:${port}`);
  console.log(`  Admin UI: http://localhost:${port}/`);
  console.log(`  API:      http://localhost:${port}/api/health`);
});
