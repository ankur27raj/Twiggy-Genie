import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { getContextualSuggestions } from "../services/contextService.js";

export const contextRouter = Router();

contextRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const context = await getContextualSuggestions(req.user!);
    res.json(context);
  } catch (err) {
    next(err);
  }
});
