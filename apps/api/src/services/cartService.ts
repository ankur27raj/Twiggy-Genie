import crypto from "node:crypto";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../db/pool.js";
import {
  MAX_QTY_PER_ITEM,
  type VegType,
} from "../domain/constants.js";
import { estimateDeliveryMinutes, haversineDistanceKm } from "../domain/geo.js";
import { evaluateDishSafety } from "../domain/guardrails.js";
import { calculateOrderPricing, computeCartHash } from "../domain/pricing.js";
import { AppError } from "../lib/errors.js";
import type { UserProfile } from "./authService.js";

interface DishWithRestaurantRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  restaurant_name: string;
  restaurant_city: string;
  restaurant_lat: number;
  restaurant_lng: number;
  restaurant_is_open: boolean;
}

interface CartJoinedRow extends DishWithRestaurantRow {
  quantity: number;
}

export interface CartViewItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_is_open: boolean;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  eta_minutes: number;
  safe_for_user: boolean;
  safety_reasons: string[];
}

export interface CartView {
  items: CartViewItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  default_budget: number;
  within_default_budget: boolean;
  exceeds_high_value_threshold: boolean;
  has_closed_restaurant: boolean;
  has_safety_violation: boolean;
  cart_hash: string;
}

async function invalidateOpenConfirmations(
  clientOrQuery: { query: PoolClient["query"] },
  userId: string
): Promise<void> {
  await clientOrQuery.query(
    `UPDATE order_confirmations
     SET invalidated_at = NOW()
     WHERE user_id = $1 AND used_at IS NULL AND invalidated_at IS NULL`,
    [userId]
  );
}

export async function getCartForUser(
  user: UserProfile,
  client?: PoolClient
): Promise<CartView> {
  const exec = client ? client.query.bind(client) : query;
  const res = await exec<CartJoinedRow>(
    `SELECT
       d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
       d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating,
       r.name AS restaurant_name, r.city AS restaurant_city,
       r.lat AS restaurant_lat, r.lng AS restaurant_lng,
       r.is_open AS restaurant_is_open,
       ci.quantity
     FROM cart_items ci
     JOIN dishes d ON d.id = ci.dish_id
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE ci.user_id = $1
     ORDER BY ci.updated_at ASC, d.id ASC`,
    [user.id]
  );

  const items: CartViewItem[] = res.rows.map((row) => {
    const distanceKm = haversineDistanceKm(
      user.lat,
      user.lng,
      row.restaurant_lat,
      row.restaurant_lng
    );
    const safety = evaluateDishSafety(row, {
      diet: user.diet,
      allergens: user.allergens,
    });
    return {
      dish_id: row.id,
      dish_name: row.name,
      restaurant_id: row.restaurant_id,
      restaurant_name: row.restaurant_name,
      restaurant_is_open: row.restaurant_is_open,
      veg_type: row.veg_type,
      jain_friendly: row.jain_friendly,
      spice_level: row.spice_level,
      allergens: row.allergens,
      unit_price: row.price,
      quantity: row.quantity,
      line_total: row.price * row.quantity,
      eta_minutes: estimateDeliveryMinutes(row.prep_minutes, distanceKm),
      safe_for_user: safety.safe,
      safety_reasons: safety.reasons,
    };
  });

  const pricing = calculateOrderPricing(items);
  const etaMinutes =
    items.length > 0 ? Math.max(...items.map((i) => i.eta_minutes)) : 0;
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const cartHash = computeCartHash(items, user.address);

  return {
    items,
    item_count: itemCount,
    subtotal: pricing.subtotal,
    delivery_fee: pricing.delivery_fee,
    taxes: pricing.taxes,
    total: pricing.total,
    eta_minutes: etaMinutes,
    delivery_address: user.address,
    default_budget: user.default_budget,
    within_default_budget: pricing.total <= user.default_budget,
    exceeds_high_value_threshold: pricing.exceeds_high_value_threshold,
    has_closed_restaurant: items.some((i) => !i.restaurant_is_open),
    has_safety_violation: items.some((i) => !i.safe_for_user),
    cart_hash: cartHash,
  };
}

async function findSafeAlternatives(
  dish: DishWithRestaurantRow,
  user: UserProfile
) {
  const candidatesRes = await query<DishWithRestaurantRow>(
    `SELECT
       d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
       d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating,
       r.name AS restaurant_name, r.city AS restaurant_city,
       r.lat AS restaurant_lat, r.lng AS restaurant_lng,
       r.is_open AS restaurant_is_open
     FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.city = $1
       AND r.is_open = TRUE
       AND d.id <> $2
     ORDER BY
       (CASE WHEN d.restaurant_id = $3 THEN 0 ELSE 1 END),
       ABS(d.price - $4) ASC,
       d.rating DESC
     LIMIT 60`,
    [user.city, dish.id, dish.restaurant_id, dish.price]
  );

  return candidatesRes.rows
    .filter((candidate) =>
      evaluateDishSafety(candidate, {
        diet: user.diet,
        allergens: user.allergens,
      }).safe
    )
    .slice(0, 3)
    .map((a) => ({
      dish_id: a.id,
      name: a.name,
      restaurant_id: a.restaurant_id,
      restaurant_name: a.restaurant_name,
      price: a.price,
      veg_type: a.veg_type,
      jain_friendly: a.jain_friendly,
      spice_level: a.spice_level,
      allergens: a.allergens,
    }));
}

export async function addToCart(
  user: UserProfile,
  dishIdRaw: string,
  quantity = 1
): Promise<CartView> {
  const dishId = dishIdRaw.trim().toUpperCase();
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY_PER_ITEM) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Quantity must be an integer between 1 and ${MAX_QTY_PER_ITEM}.`
    );
  }

  const dishRes = await query<DishWithRestaurantRow>(
    `SELECT
       d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
       d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating,
       r.name AS restaurant_name, r.city AS restaurant_city,
       r.lat AS restaurant_lat, r.lng AS restaurant_lng,
       r.is_open AS restaurant_is_open
     FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE UPPER(d.id) = $1`,
    [dishId]
  );
  const dish = dishRes.rows[0];
  if (!dish) {
    throw new AppError(404, "DISH_NOT_FOUND", `Dish "${dishIdRaw}" not found.`);
  }

  // Hard guardrail #1: closed restaurants cannot accept orders/cart additions.
  if (!dish.restaurant_is_open) {
    const safeAlternatives = await findSafeAlternatives(dish, user);
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${dish.restaurant_name} (${dish.restaurant_id}) is currently closed and cannot take orders.`,
      {
        dish_id: dish.id,
        restaurant_id: dish.restaurant_id,
        safe_alternatives: safeAlternatives,
      }
    );
  }

  // Hard guardrail #2 & #3: diet & allergen safety enforced in code, never prompt-only.
  const safety = evaluateDishSafety(dish, {
    diet: user.diet,
    allergens: user.allergens,
  });
  if (!safety.safe) {
    const safeAlternatives = await findSafeAlternatives(dish, user);
    const code = !safety.allergenOk ? "ALLERGEN_VIOLATION" : "DIET_VIOLATION";
    throw new AppError(
      422,
      code,
      `Blocked adding "${dish.name}" (${dish.id}): ${safety.reasons.join("; ")}.`,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        violations: safety.reasons,
        matched_allergens: safety.matchedAllergens,
        user_diet: user.diet,
        user_allergens: user.allergens,
        safe_alternatives: safeAlternatives,
      }
    );
  }

  return withTransaction(async (client) => {
    const existing = await client.query<{ quantity: number }>(
      "SELECT quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2 FOR UPDATE",
      [user.id, dish.id]
    );
    const newQty = (existing.rows[0]?.quantity ?? 0) + quantity;
    if (newQty > MAX_QTY_PER_ITEM) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `Cannot exceed ${MAX_QTY_PER_ITEM} of a single item in the cart.`
      );
    }

    if (existing.rowCount && existing.rowCount > 0) {
      await client.query(
        "UPDATE cart_items SET quantity = $3, updated_at = NOW() WHERE user_id = $1 AND dish_id = $2",
        [user.id, dish.id, newQty]
      );
    } else {
      await client.query(
        `INSERT INTO cart_items (id, user_id, dish_id, quantity)
         VALUES ($1, $2, $3, $4)`,
        [crypto.randomUUID(), user.id, dish.id, newQty]
      );
    }

    await invalidateOpenConfirmations(client, user.id);
    return getCartForUser(user, client);
  });
}

export async function updateCartItemQuantity(
  user: UserProfile,
  dishIdRaw: string,
  quantity: number
): Promise<CartView> {
  const dishId = dishIdRaw.trim().toUpperCase();
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QTY_PER_ITEM) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Quantity must be an integer between 0 and ${MAX_QTY_PER_ITEM}.`
    );
  }

  if (quantity === 0) {
    return removeFromCart(user, dishId);
  }

  return withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE cart_items
       SET quantity = $3, updated_at = NOW()
       WHERE user_id = $1 AND dish_id = $2`,
      [user.id, dishId, quantity]
    );
    if (!updated.rowCount) {
      throw new AppError(
        404,
        "NOT_FOUND",
        `Dish "${dishId}" is not in your cart.`
      );
    }
    await invalidateOpenConfirmations(client, user.id);
    return getCartForUser(user, client);
  });
}

export async function removeFromCart(
  user: UserProfile,
  dishIdRaw: string
): Promise<CartView> {
  const dishId = dishIdRaw.trim().toUpperCase();
  return withTransaction(async (client) => {
    await client.query(
      "DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2",
      [user.id, dishId]
    );
    await invalidateOpenConfirmations(client, user.id);
    return getCartForUser(user, client);
  });
}

export async function clearCart(user: UserProfile): Promise<CartView> {
  return withTransaction(async (client) => {
    await client.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);
    await invalidateOpenConfirmations(client, user.id);
    return getCartForUser(user, client);
  });
}
