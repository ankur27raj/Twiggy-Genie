import { Router } from "express";
import { z } from "zod";
import { createEvalUserAndToken } from "../services/authService.js";

export const evalRouter = Router();

const evalTokenSchema = z.object({
  diet: z.string().min(1),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1),
  budget: z.coerce.number().int().positive().max(100000).default(500),
  address: z.string().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

/**
 * Required automated evaluator contract:
 * POST /api/eval/token
 * Body: {"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Response: {"token": "...", "user": {...}}
 */
evalRouter.post("/token", async (req, res, next) => {
  try {
    const body = evalTokenSchema.parse(req.body);
    const { token, user } = await createEvalUserAndToken(body);
    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});
