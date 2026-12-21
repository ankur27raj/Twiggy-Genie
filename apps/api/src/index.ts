import { config } from "./config.js";
import { createApp } from "./app.js";
import { closePool } from "./db/pool.js";

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(
    `[api] Twiggy Genie API & MCP server listening on http://localhost:${config.port}`
  );
  console.log(`[api] MCP endpoint: http://localhost:${config.port}/mcp`);
  console.log(`[api] Eval token endpoint: POST http://localhost:${config.port}/api/eval/token`);
});

function shutdown(signal: string) {
  console.log(`[api] Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
