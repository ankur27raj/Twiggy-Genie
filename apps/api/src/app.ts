import cors from "cors";
import express from "express";
import { config } from "./config.js";
import {
  mcpPostHandlers,
  mcpUnsupportedHandlers,
} from "./mcp/route.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { authRouter } from "./routes/auth.js";
import { cartRouter } from "./routes/cart.js";
import { evalRouter } from "./routes/eval.js";
import { healthRouter } from "./routes/health.js";
import { meRouter } from "./routes/me.js";
import { ordersRouter } from "./routes/orders.js";
import { restaurantsRouter } from "./routes/restaurants.js";

export function createApp() {
  const app = express();

  const allowAll = config.corsOrigins.includes("*");
  app.use(
    cors({
      origin: allowAll
        ? true
        : (origin, callback) => {
            if (!origin || config.corsOrigins.includes(origin)) {
              callback(null, true);
              return;
            }
            callback(null, false);
          },
      credentials: true,
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "Accept",
        "Mcp-Session-Id",
        "MCP-Protocol-Version",
        "Last-Event-ID",
      ],
      exposedHeaders: ["Mcp-Session-Id"],
    })
  );

  app.use(express.json({ limit: "1mb" }));

  // Root info endpoint
  app.get("/", (_req, res) => {
    res.json({
      service: "Twiggy Genie Commerce API & MCP Server",
      endpoints: {
        health: "/health",
        eval_token: "POST /api/eval/token",
        mcp: "POST /mcp (Streamable HTTP, Bearer auth)",
        rest: "/api/*",
      },
    });
  });

  app.use("/", healthRouter);
  app.use("/api/eval", evalRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/me", meRouter);
  app.use("/api/restaurants", restaurantsRouter);
  app.use("/api/cart", cartRouter);
  app.use("/api/orders", ordersRouter);

  // Remote MCP endpoint (Streamable HTTP)
  app.post("/mcp", ...mcpPostHandlers);
  app.get("/mcp", ...mcpUnsupportedHandlers);
  app.delete("/mcp", ...mcpUnsupportedHandlers);

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: `Route ${req.method} ${req.path} not found.`,
      },
    });
  });

  app.use(errorHandler);
  return app;
}
