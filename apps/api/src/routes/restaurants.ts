import { Router } from "express";
import { z } from "zod";
import { optionalAuth } from "../middleware/auth.js";
import { getMenu, searchRestaurants } from "../services/catalogService.js";

export const restaurantsRouter = Router();

const boolQuery = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
  .transform((v) => v === true || v === "true" || v === "1");

const searchQuerySchema = z.object({
  query: z.string().optional(),
  city: z.string().optional(),
  cuisine: z.string().optional(),
  veg_only: boolQuery.optional(),
  diet: z.string().optional(),
  max_price: z.coerce.number().int().positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_minutes: z.coerce.number().int().positive().optional(),
  min_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  exclude_allergens: z
    .string()
    .transform((s) =>
      s
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
    )
    .optional(),
  include_closed: boolQuery.optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

const menuQuerySchema = z.object({
  query: z.string().optional(),
  diet_filter: z.string().optional(),
  exclude_allergens: z
    .string()
    .transform((s) =>
      s
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
    )
    .optional(),
  max_price: z.coerce.number().int().positive().optional(),
  min_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  max_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  only_safe_for_user: boolQuery.optional(),
});

restaurantsRouter.get("/", optionalAuth, async (req, res, next) => {
  try {
    const params = searchQuerySchema.parse(req.query);
    const result = await searchRestaurants(params, req.user);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

restaurantsRouter.get("/:id/menu", optionalAuth, async (req, res, next) => {
  try {
    const params = menuQuerySchema.parse(req.query);
    const result = await getMenu(
      { ...params, restaurant_id: String(req.params.id) },
      req.user
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});
