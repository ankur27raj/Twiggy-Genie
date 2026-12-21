import { Router } from "express";
import { query } from "../db/pool.js";

export const healthRouter = Router();

healthRouter.get("/health", async (_req, res) => {
  try {
    await query("SELECT 1");
    res.json({
      ok: true,
      service: "twiggy-genie-api",
      db: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[health] DB ping failed:", (err as Error).message);
    res.status(503).json({
      ok: false,
      service: "twiggy-genie-api",
      db: "disconnected",
      timestamp: new Date().toISOString(),
    });
  }
});
