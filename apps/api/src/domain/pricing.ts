import crypto from "node:crypto";
import {
  FREE_DELIVERY_SUBTOTAL_INR,
  GST_RATE,
  HIGH_VALUE_THRESHOLD_INR,
  STANDARD_DELIVERY_FEE_INR,
} from "./constants.js";

export interface CartHashItem {
  dish_id: string;
  restaurant_id: string;
  quantity: number;
  unit_price: number;
}

export interface OrderPricing {
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  exceeds_high_value_threshold: boolean;
}

export function calculateOrderPricing(
  items: readonly Pick<CartHashItem, "unit_price" | "quantity">[]
): OrderPricing {
  const subtotal = items.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0
  );
  if (subtotal <= 0) {
    return {
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total: 0,
      exceeds_high_value_threshold: false,
    };
  }
  const delivery_fee =
    subtotal >= FREE_DELIVERY_SUBTOTAL_INR ? 0 : STANDARD_DELIVERY_FEE_INR;
  const taxes = Math.round(subtotal * GST_RATE);
  const total = subtotal + delivery_fee + taxes;
  return {
    subtotal,
    delivery_fee,
    taxes,
    total,
    exceeds_high_value_threshold: total > HIGH_VALUE_THRESHOLD_INR,
  };
}

/**
 * Deterministic SHA-256 fingerprint of a user's cart + delivery address.
 * Any change to items, quantities, prices, or address invalidates preview confirmation IDs.
 */
export function computeCartHash(
  items: readonly CartHashItem[],
  deliveryAddress: string
): string {
  const normalizedItems = [...items]
    .map((item) => ({
      dish_id: item.dish_id,
      restaurant_id: item.restaurant_id,
      quantity: item.quantity,
      unit_price: item.unit_price,
    }))
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id));

  const payload = JSON.stringify({
    items: normalizedItems,
    delivery_address: deliveryAddress.trim(),
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}
