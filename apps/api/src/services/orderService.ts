import crypto from "node:crypto";
import { config } from "../config.js";
import { query, withTransaction } from "../db/pool.js";
import {
  HIGH_VALUE_THRESHOLD_INR,
  type OrderStatus,
} from "../domain/constants.js";
import {
  buildStatusHistory,
  computeEtaRemainingMinutes,
  isCancellable,
  type StatusHistoryEntry,
} from "../domain/lifecycle.js";
import {
  generateConfirmationId,
  generateOrderId,
} from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { UserProfile } from "./authService.js";
import { getCartForUser } from "./cartService.js";

interface ConfirmationRow {
  id: string;
  user_id: string;
  cart_hash: string;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  requires_high_value_confirm: boolean;
  expires_at: Date;
  used_at: Date | null;
  invalidated_at: Date | null;
}

interface OrderRow {
  id: string;
  user_id: string;
  confirmation_id: string;
  status: OrderStatus;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  cancel_reason: string | null;
  status_history: StatusHistoryEntry[];
  placed_at: Date;
  updated_at: Date;
  cancelled_at: Date | null;
}

interface OrderItemRow {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  unit_price: number;
  quantity: number;
}

export interface OrderView {
  order_id: string;
  status: OrderStatus;
  can_cancel: boolean;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  eta_remaining_minutes: number;
  cancel_reason: string | null;
  status_history: StatusHistoryEntry[];
  items: OrderItemRow[];
  placed_at: string;
  updated_at: string;
  cancelled_at: string | null;
}

export async function previewOrder(user: UserProfile) {
  return withTransaction(async (client) => {
    const cart = await getCartForUser(user, client);

    if (cart.items.length === 0) {
      throw new AppError(
        400,
        "EMPTY_CART",
        "Your cart is empty. Add at least one dish before previewing an order."
      );
    }

    const closedItems = cart.items.filter((i) => !i.restaurant_is_open);
    if (closedItems.length > 0) {
      throw new AppError(
        409,
        "RESTAURANT_CLOSED",
        `Cannot preview order because restaurant(s) are closed: ${closedItems
          .map((i) => `${i.restaurant_name} (${i.restaurant_id})`)
          .join(", ")}.`,
        { closed_items: closedItems }
      );
    }

    const unsafeItems = cart.items.filter((i) => !i.safe_for_user);
    if (unsafeItems.length > 0) {
      throw new AppError(
        422,
        "DIET_VIOLATION",
        "Cart contains item(s) that violate your current diet or allergen profile.",
        {
          unsafe_items: unsafeItems.map((i) => ({
            dish_id: i.dish_id,
            dish_name: i.dish_name,
            reasons: i.safety_reasons,
          })),
        }
      );
    }

    // Invalidate older unused confirmations so only the latest preview is active.
    await client.query(
      `UPDATE order_confirmations
       SET invalidated_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL AND invalidated_at IS NULL`,
      [user.id]
    );

    const confirmationId = generateConfirmationId();
    const expiresAt = new Date(
      Date.now() + config.confirmationTtlMinutes * 60 * 1000
    );
    const requiresHighValueConfirm = cart.total > HIGH_VALUE_THRESHOLD_INR;

    await client.query(
      `INSERT INTO order_confirmations (
         id, user_id, cart_hash, delivery_address,
         subtotal, delivery_fee, taxes, total, eta_minutes,
         requires_high_value_confirm, expires_at
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        confirmationId,
        user.id,
        cart.cart_hash,
        user.address,
        cart.subtotal,
        cart.delivery_fee,
        cart.taxes,
        cart.total,
        cart.eta_minutes,
        requiresHighValueConfirm,
        expiresAt,
      ]
    );

    const warnings: string[] = [];
    if (!cart.within_default_budget) {
      warnings.push(
        `Order total ₹${cart.total} exceeds your default budget of ₹${user.default_budget}.`
      );
    }
    if (requiresHighValueConfirm) {
      warnings.push(
        `High-value order (> ₹${HIGH_VALUE_THRESHOLD_INR}): explicit re-confirmation (confirm_high_value=true) is required to place this order.`
      );
    }

    return {
      confirmation_id: confirmationId,
      expires_at: expiresAt.toISOString(),
      expires_in_seconds: config.confirmationTtlMinutes * 60,
      delivery_address: user.address,
      items: cart.items,
      subtotal: cart.subtotal,
      delivery_fee: cart.delivery_fee,
      taxes: cart.taxes,
      total: cart.total,
      eta_minutes: cart.eta_minutes,
      within_default_budget: cart.within_default_budget,
      requires_high_value_confirm: requiresHighValueConfirm,
      high_value_threshold_inr: HIGH_VALUE_THRESHOLD_INR,
      warnings,
      next_step: requiresHighValueConfirm
        ? "Show this full summary and ask the user to explicitly confirm the high-value total above ₹2,000 before calling place_order with confirm_high_value=true."
        : "Show this full summary and wait for explicit user confirmation before calling place_order with this confirmation_id.",
    };
  });
}

export async function placeOrder(
  user: UserProfile,
  confirmationId: string,
  confirmHighValue = false
): Promise<OrderView> {
  if (!confirmationId || !confirmationId.trim()) {
    throw new AppError(
      400,
      "CONFIRMATION_REQUIRED",
      "A valid confirmation_id from preview_order is required before placing an order."
    );
  }

  return withTransaction(async (client) => {
    const confRes = await client.query<ConfirmationRow>(
      `SELECT * FROM order_confirmations WHERE id = $1 FOR UPDATE`,
      [confirmationId.trim()]
    );
    const conf = confRes.rows[0];

    // Strict per-user isolation: never disclose another user's confirmation ID.
    if (!conf || conf.user_id !== user.id) {
      throw new AppError(
        400,
        "CONFIRMATION_INVALID",
        "Invalid confirmation_id. Call preview_order to generate a fresh confirmation."
      );
    }

    if (conf.used_at) {
      throw new AppError(
        409,
        "CONFIRMATION_ALREADY_USED",
        "This confirmation_id has already been used to place an order."
      );
    }

    if (conf.invalidated_at) {
      throw new AppError(
        409,
        "CART_CHANGED_AFTER_PREVIEW",
        "Your cart or profile changed after preview_order. Please call preview_order again."
      );
    }

    if (conf.expires_at.getTime() <= Date.now()) {
      throw new AppError(
        409,
        "CONFIRMATION_EXPIRED",
        "This confirmation_id has expired. Please call preview_order again."
      );
    }

    const cart = await getCartForUser(user, client);
    if (cart.items.length === 0) {
      throw new AppError(
        400,
        "EMPTY_CART",
        "Your cart is empty. Add items and call preview_order first."
      );
    }

    // Verify cart contents, prices, and delivery address match the preview snapshot exactly.
    if (cart.cart_hash !== conf.cart_hash) {
      throw new AppError(
        409,
        "CART_CHANGED_AFTER_PREVIEW",
        "Cart contents or delivery address changed after preview_order. Call preview_order again."
      );
    }

    // Re-check restaurant open state & diet/allergen guardrails right before commit.
    const closedItems = cart.items.filter((i) => !i.restaurant_is_open);
    if (closedItems.length > 0) {
      throw new AppError(
        409,
        "RESTAURANT_CLOSED",
        `Cannot place order because restaurant(s) are closed: ${closedItems
          .map((i) => i.restaurant_name)
          .join(", ")}.`
      );
    }

    const unsafeItems = cart.items.filter((i) => !i.safe_for_user);
    if (unsafeItems.length > 0) {
      throw new AppError(
        422,
        "DIET_VIOLATION",
        "Cart contains item(s) violating your diet or allergen constraints."
      );
    }

    // High-value guardrail enforced in backend code (> ₹2,000).
    if (
      (conf.requires_high_value_confirm ||
        cart.total > HIGH_VALUE_THRESHOLD_INR) &&
      !confirmHighValue
    ) {
      throw new AppError(
        409,
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Order total ₹${cart.total} is above ₹${HIGH_VALUE_THRESHOLD_INR}. Ask the user to confirm this high-value amount and retry place_order with confirm_high_value=true.`,
        {
          total: cart.total,
          threshold: HIGH_VALUE_THRESHOLD_INR,
          confirmation_id: conf.id,
        }
      );
    }

    const now = new Date();
    const orderId = generateOrderId();
    const initialHistory: StatusHistoryEntry[] = [
      {
        status: "PLACED",
        at: now.toISOString(),
        note: "Order received by Twiggy",
      },
    ];

    await client.query(
      `UPDATE order_confirmations SET used_at = $2 WHERE id = $1`,
      [conf.id, now]
    );

    const orderInsert = await client.query<OrderRow>(
      `INSERT INTO orders (
         id, user_id, confirmation_id, status, delivery_address,
         subtotal, delivery_fee, taxes, total, eta_minutes,
         status_history, placed_at, updated_at
       )
       VALUES ($1,$2,$3,'PLACED',$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$11)
       RETURNING *`,
      [
        orderId,
        user.id,
        conf.id,
        conf.delivery_address,
        cart.subtotal,
        cart.delivery_fee,
        cart.taxes,
        cart.total,
        cart.eta_minutes,
        JSON.stringify(initialHistory),
        now,
      ]
    );

    for (const item of cart.items) {
      await client.query(
        `INSERT INTO order_items (
           id, order_id, dish_id, dish_name, restaurant_id, restaurant_name, unit_price, quantity
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          crypto.randomUUID(),
          orderId,
          item.dish_id,
          item.dish_name,
          item.restaurant_id,
          item.restaurant_name,
          item.unit_price,
          item.quantity,
        ]
      );
    }

    await client.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);

    const items: OrderItemRow[] = cart.items.map((item) => ({
      dish_id: item.dish_id,
      dish_name: item.dish_name,
      restaurant_id: item.restaurant_id,
      restaurant_name: item.restaurant_name,
      unit_price: item.unit_price,
      quantity: item.quantity,
    }));

    return toOrderView(orderInsert.rows[0], items, now);
  });
}

function toOrderView(
  row: OrderRow,
  items: OrderItemRow[],
  now: Date
): OrderView {
  return {
    order_id: row.id,
    status: row.status,
    can_cancel: isCancellable(row.status),
    delivery_address: row.delivery_address,
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    taxes: row.taxes,
    total: row.total,
    eta_minutes: row.eta_minutes,
    eta_remaining_minutes: computeEtaRemainingMinutes(
      row.eta_minutes,
      row.placed_at,
      row.status,
      now
    ),
    cancel_reason: row.cancel_reason,
    status_history: row.status_history,
    items,
    placed_at: row.placed_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    cancelled_at: row.cancelled_at ? row.cancelled_at.toISOString() : null,
  };
}

async function advanceOrderIfNeeded(row: OrderRow, now: Date): Promise<OrderRow> {
  const { status, history, changed } = buildStatusHistory(
    row.placed_at,
    row.status,
    Array.isArray(row.status_history) ? row.status_history : [],
    config.simTimingsSec,
    now
  );
  if (!changed) return row;

  const updated = await query<OrderRow>(
    `UPDATE orders
     SET status = $2,
         status_history = $3::jsonb,
         updated_at = $4
     WHERE id = $1 AND status <> 'CANCELLED'
     RETURNING *`,
    [row.id, status, JSON.stringify(history), now]
  );
  return updated.rows[0] ?? row;
}

export async function listOrders(user: UserProfile): Promise<OrderView[]> {
  const now = new Date();
  const orderRes = await query<OrderRow>(
    "SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 50",
    [user.id]
  );
  if (orderRes.rows.length === 0) return [];

  const advancedRows = await Promise.all(
    orderRes.rows.map((r) => advanceOrderIfNeeded(r, now))
  );

  const orderIds = advancedRows.map((o) => o.id);
  const itemsRes = await query<OrderItemRow & { order_id: string }>(
    `SELECT order_id, dish_id, dish_name, restaurant_id, restaurant_name, unit_price, quantity
     FROM order_items
     WHERE order_id = ANY($1::text[])`,
    [orderIds]
  );
  const itemsByOrder = new Map<string, OrderItemRow[]>();
  for (const item of itemsRes.rows) {
    const arr = itemsByOrder.get(item.order_id) ?? [];
    arr.push({
      dish_id: item.dish_id,
      dish_name: item.dish_name,
      restaurant_id: item.restaurant_id,
      restaurant_name: item.restaurant_name,
      unit_price: item.unit_price,
      quantity: item.quantity,
    });
    itemsByOrder.set(item.order_id, arr);
  }

  return advancedRows.map((row) =>
    toOrderView(row, itemsByOrder.get(row.id) ?? [], now)
  );
}

export async function trackOrder(
  user: UserProfile,
  orderIdRaw: string
): Promise<OrderView> {
  const now = new Date();
  const res = await query<OrderRow>(
    "SELECT * FROM orders WHERE UPPER(id) = UPPER($1) AND user_id = $2",
    [orderIdRaw.trim(), user.id]
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, "NOT_FOUND", `Order "${orderIdRaw}" not found.`);
  }

  const advanced = await advanceOrderIfNeeded(row, now);
  const itemsRes = await query<OrderItemRow>(
    `SELECT dish_id, dish_name, restaurant_id, restaurant_name, unit_price, quantity
     FROM order_items
     WHERE order_id = $1`,
    [advanced.id]
  );
  return toOrderView(advanced, itemsRes.rows, now);
}

export async function cancelOrder(
  user: UserProfile,
  orderIdRaw: string,
  reason = "Cancelled by user"
): Promise<OrderView> {
  const now = new Date();
  const orderId = orderIdRaw.trim();

  return withTransaction(async (client) => {
    const res = await client.query<OrderRow>(
      "SELECT * FROM orders WHERE UPPER(id) = UPPER($1) AND user_id = $2 FOR UPDATE",
      [orderId, user.id]
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(404, "NOT_FOUND", `Order "${orderIdRaw}" not found.`);
    }

    const { status: currentSimulated, history } = buildStatusHistory(
      row.placed_at,
      row.status,
      Array.isArray(row.status_history) ? row.status_history : [],
      config.simTimingsSec,
      now
    );

    if (currentSimulated === "CANCELLED") {
      const itemsRes = await client.query<OrderItemRow>(
        `SELECT dish_id, dish_name, restaurant_id, restaurant_name, unit_price, quantity
         FROM order_items WHERE order_id = $1`,
        [row.id]
      );
      return toOrderView(row, itemsRes.rows, now);
    }

    if (!isCancellable(currentSimulated)) {
      throw new AppError(
        409,
        "CANNOT_CANCEL_ORDER",
        `Order ${row.id} is already ${currentSimulated} and can no longer be cancelled.`,
        { current_status: currentSimulated }
      );
    }

    const cleanReason = reason.trim() || "Cancelled by user";
    const updatedHistory: StatusHistoryEntry[] = [
      ...history,
      {
        status: "CANCELLED",
        at: now.toISOString(),
        note: cleanReason,
      },
    ];

    const updated = await client.query<OrderRow>(
      `UPDATE orders
       SET status = 'CANCELLED',
           cancel_reason = $2,
           status_history = $3::jsonb,
           cancelled_at = $4,
           updated_at = $4
       WHERE id = $1
       RETURNING *`,
      [row.id, cleanReason, JSON.stringify(updatedHistory), now]
    );

    const itemsRes = await client.query<OrderItemRow>(
      `SELECT dish_id, dish_name, restaurant_id, restaurant_name, unit_price, quantity
       FROM order_items WHERE order_id = $1`,
      [row.id]
    );

    return toOrderView(updated.rows[0], itemsRes.rows, now);
  });
}
