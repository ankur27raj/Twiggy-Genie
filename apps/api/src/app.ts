import cors from "cors";
import express from "express";
import { config } from "./config.js";
import { hashToken } from "./lib/crypto.js";
import {
  mcpPostHandlers,
  mcpUnsupportedHandlers,
} from "./mcp/route.js";
import { extractBearerToken } from "./middleware/auth.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createRateLimiter } from "./middleware/rateLimit.js";
import { authRouter } from "./routes/auth.js";
import { cartRouter } from "./routes/cart.js";
import { contextRouter } from "./routes/context.js";
import { conversationsRouter } from "./routes/conversations.js";
import { evalRouter } from "./routes/eval.js";
import { groupOrdersRouter } from "./routes/groupOrders.js";
import { healthRouter } from "./routes/health.js";
import { meRouter } from "./routes/me.js";
import { ordersRouter } from "./routes/orders.js";
import { restaurantsRouter } from "./routes/restaurants.js";

export function createApp() {
  const app = express();
  // Trust Render's reverse proxy so req.ip reflects the real client IP for rate limiting.
  app.set("trust proxy", 1);

  const evalTokenLimiter = createRateLimiter({
    name: "eval-token",
    windowMs: 15 * 60 * 1000,
    max: 30,
  });
  const authLimiter = createRateLimiter({
    name: "auth",
    windowMs: 15 * 60 * 1000,
    max: 30,
  });
  const mcpLimiter = createRateLimiter({
    name: "mcp",
    windowMs: 60 * 1000,
    max: 120,
    keyFn: (req) => {
      const token = extractBearerToken(req);
      return token ? `tok_${hashToken(token).slice(0, 16)}` : `ip_${req.ip || "unknown"}`;
    },
  });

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
        "X-Group-Token",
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
  app.post("/api/eval/token", evalTokenLimiter);
  app.use("/api/eval", evalRouter);
  app.post("/api/auth/signup", authLimiter);
  app.post("/api/auth/login", authLimiter);
  app.use("/api/auth", authRouter);
  app.use("/api/me", meRouter);
  app.use("/api/restaurants", restaurantsRouter);
  app.use("/api/cart", cartRouter);
  app.use("/api/context", contextRouter);
  app.use("/api/conversations", conversationsRouter);
  app.use("/api/groups", groupOrdersRouter);
  app.use("/api/orders", ordersRouter);

  // Remote MCP endpoint (Streamable HTTP)
  app.post("/mcp", mcpLimiter, ...mcpPostHandlers);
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
