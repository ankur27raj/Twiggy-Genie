import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { updateUserProfile } from "../services/authService.js";

export const meRouter = Router();

const updateMeSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  city: z.string().min(1).optional(),
  address: z.string().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: z.string().min(1).optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.coerce.number().int().positive().max(100000).optional(),
});

meRouter.get("/", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

meRouter.patch("/", requireAuth, async (req, res, next) => {
  try {
    const body = updateMeSchema.parse(req.body);
    const user = await updateUserProfile(req.user!.id, body);
    res.json({ user });
  } catch (err) {
    next(err);
  }
});
