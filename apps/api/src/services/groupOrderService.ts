import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { config } from "../config.js";
import { query, withTransaction } from "../db/pool.js";
import {
  HIGH_VALUE_THRESHOLD_INR,
  MAX_QTY_PER_ITEM,
  type Diet,
  type VegType,
} from "../domain/constants.js";
import { estimateDeliveryMinutes, haversineDistanceKm } from "../domain/geo.js";
import {
  evaluateDishSafety,
  sanitizeMerchantText,
} from "../domain/guardrails.js";
import { type StatusHistoryEntry } from "../domain/lifecycle.js";
import {
  normalizeAllergens,
  normalizeDiet,
} from "../domain/normalize.js";
import { calculateOrderPricing, computeCartHash } from "../domain/pricing.js";
import {
  generateConfirmationId,
  generateOpaqueToken,
  generateOrderId,
  hashToken,
} from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { UserProfile } from "./authService.js";

export type GroupOrderStatus = "OPEN" | "LOCKED" | "ORDERED" | "CANCELLED";

const GROUP_TTL_HOURS = 2;

// Real-time pub/sub emitter so connected SSE listeners receive instant group updates.
const groupEvents = new EventEmitter();
groupEvents.setMaxListeners(100);

export function subscribeToGroup(
  groupId: string,
  handler: () => void
): () => void {
  const channel = `group:${groupId}`;
  groupEvents.on(channel, handler);
  return () => {
    groupEvents.off(channel, handler);
  };
}

function notifyGroup(groupId: string): void {
  groupEvents.emit(`group:${groupId}`);
}

interface GroupRow {
  id: string;
  host_user_id: string;
  restaurant_id: string;
  title: string;
  status: GroupOrderStatus;
  order_id: string | null;
  confirmation_id: string | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
  restaurant_name: string;
  restaurant_city: string;
  restaurant_cuisine: string;
  restaurant_description: string;
  restaurant_lat: number;
  restaurant_lng: number;
  restaurant_rating: number;
  restaurant_is_open: boolean;
  host_name: string;
  host_diet: Diet;
  host_allergens: string[];
  host_lat: number;
  host_lng: number;
  host_address: string;
}

interface ParticipantRow {
  id: string;
  group_id: string;
  user_id: string | null;
  display_name: string;
  diet: Diet;
  allergens: string[];
  is_host: boolean;
  created_at: Date;
}

interface GroupItemJoinedRow {
  id: string;
  participant_id: string;
  participant_name: string;
  participant_is_host: boolean;
  participant_diet: Diet;
  participant_allergens: string[];
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  prep_minutes: number;
  quantity: number;
}

export interface GroupParticipantContext {
  participant_id: string;
  display_name: string;
  diet: Diet;
  allergens: string[];
  is_host: boolean;
  user_id: string | null;
}

async function fetchGroupRow(groupId: string): Promise<GroupRow> {
  const res = await query<GroupRow>(
    `SELECT
       g.*,
       r.name AS restaurant_name,
       r.city AS restaurant_city,
       r.cuisine AS restaurant_cuisine,
       r.description AS restaurant_description,
       r.lat AS restaurant_lat,
       r.lng AS restaurant_lng,
       r.rating AS restaurant_rating,
       r.is_open AS restaurant_is_open,
       u.name AS host_name,
       u.diet AS host_diet,
       u.allergens AS host_allergens,
       u.lat AS host_lat,
       u.lng AS host_lng,
       u.address AS host_address
     FROM group_orders g
     JOIN restaurants r ON r.id = g.restaurant_id
     JOIN users u ON u.id = g.host_user_id
     WHERE g.id = $1`,
    [groupId.trim()]
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, "NOT_FOUND", `Group order "${groupId}" not found.`);
  }
  return row;
}

export async function resolveGroupParticipant(
  groupId: string,
  user: UserProfile | undefined,
  guestToken: string | null
): Promise<GroupParticipantContext | null> {
  if (user) {
    const hostRes = await query<ParticipantRow>(
      `SELECT id, group_id, user_id, display_name, diet, allergens, is_host, created_at
       FROM group_participants
       WHERE group_id = $1 AND user_id = $2
       LIMIT 1`,
      [groupId, user.id]
    );
    if (hostRes.rows[0]) {
      const p = hostRes.rows[0];
      return {
        participant_id: p.id,
        display_name: p.display_name,
        diet: p.diet,
        allergens: p.allergens ?? [],
        is_host: p.is_host,
        user_id: p.user_id,
      };
    }
  }

  if (guestToken) {
    const hash = hashToken(guestToken);
    const guestRes = await query<ParticipantRow>(
      `SELECT id, group_id, user_id, display_name, diet, allergens, is_host, created_at
       FROM group_participants
       WHERE group_id = $1 AND join_token_hash = $2
       LIMIT 1`,
      [groupId, hash]
    );
    if (guestRes.rows[0]) {
      const p = guestRes.rows[0];
      return {
        participant_id: p.id,
        display_name: p.display_name,
        diet: p.diet,
        allergens: p.allergens ?? [],
        is_host: p.is_host,
        user_id: p.user_id,
      };
    }
  }

  return null;
}

export async function createGroupOrder(
  host: UserProfile,
  restaurantIdRaw: string,
  titleRaw?: string,
  expiresInMinutes = GROUP_TTL_HOURS * 60
) {
  const restaurantId = restaurantIdRaw.trim().toUpperCase();
  const restRes = await query<{
    id: string;
    name: string;
    is_open: boolean;
  }>("SELECT id, name, is_open FROM restaurants WHERE UPPER(id) = $1", [
    restaurantId,
  ]);
  const rest = restRes.rows[0];
  if (!rest) {
    throw new AppError(
      404,
      "NOT_FOUND",
      `Restaurant "${restaurantIdRaw}" not found.`
    );
  }
  if (!rest.is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${rest.name} (${rest.id}) is currently closed and cannot start a group order.`
    );
  }

  const clampedMinutes = Math.min(Math.max(expiresInMinutes, 15), 480);
  const groupId = `grp_${crypto.randomBytes(6).toString("hex")}`;
  const title = titleRaw?.trim() || `${host.name.split(" ")[0]}'s group order`;
  const expiresAt = new Date(Date.now() + clampedMinutes * 60 * 1000);
  const hostParticipantId = crypto.randomUUID();

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO group_orders (id, host_user_id, restaurant_id, title, status, expires_at)
       VALUES ($1, $2, $3, $4, 'OPEN', $5)`,
      [groupId, host.id, rest.id, title.slice(0, 80), expiresAt]
    );
    await client.query(
      `INSERT INTO group_participants (
         id, group_id, user_id, display_name, diet, allergens, is_host
       )
       VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
      [hostParticipantId, groupId, host.id, host.name, host.diet, host.allergens]
    );
  });

  const view = await getGroupOrderView(groupId, {
    participant_id: hostParticipantId,
    display_name: host.name,
    diet: host.diet,
    allergens: host.allergens,
    is_host: true,
    user_id: host.id,
  });

  return {
    group: view,
    share_path: `/group/${groupId}`,
  };
}

export async function joinGroupOrder(
  groupId: string,
  input: { display_name: string; diet: string; allergens?: string[] }
) {
  const group = await fetchGroupRow(groupId);
  if (group.status !== "OPEN") {
    throw new AppError(
      409,
      "CONFLICT",
      `This group order is ${group.status} and is no longer accepting new friends.`
    );
  }
  if (group.expires_at.getTime() <= Date.now()) {
    throw new AppError(
      409,
      "CONFIRMATION_EXPIRED",
      "This group order link has expired."
    );
  }

  let diet: Diet;
  try {
    diet = normalizeDiet(input.diet);
  } catch (err) {
    throw new AppError(400, "VALIDATION_ERROR", (err as Error).message);
  }
  const allergens = normalizeAllergens(input.allergens);
  const displayName = input.display_name.trim().slice(0, 40);
  if (!displayName) {
    throw new AppError(400, "VALIDATION_ERROR", "Display name is required.");
  }

  const participantId = crypto.randomUUID();
  const guestToken = generateOpaqueToken("twg_grp");
  const tokenHash = hashToken(guestToken);

  await query(
    `INSERT INTO group_participants (
       id, group_id, user_id, display_name, diet, allergens, join_token_hash, is_host
     )
     VALUES ($1, $2, NULL, $3, $4, $5, $6, FALSE)`,
    [participantId, group.id, displayName, diet, allergens, tokenHash]
  );

  notifyGroup(group.id);

  const participant: GroupParticipantContext = {
    participant_id: participantId,
    display_name: displayName,
    diet,
    allergens,
    is_host: false,
    user_id: null,
  };
  const view = await getGroupOrderView(group.id, participant);
  return { guest_token: guestToken, participant, group: view };
}

export async function getGroupOrderView(
  groupId: string,
  me: GroupParticipantContext | null
) {
  const group = await fetchGroupRow(groupId);
  const participantsRes = await query<ParticipantRow>(
    `SELECT id, group_id, user_id, display_name, diet, allergens, is_host, created_at
     FROM group_participants
     WHERE group_id = $1
     ORDER BY is_host DESC, created_at ASC`,
    [group.id]
  );

  const itemsRes = await query<GroupItemJoinedRow>(
    `SELECT
       gi.id,
       gi.participant_id,
       p.display_name AS participant_name,
       p.is_host AS participant_is_host,
       p.diet AS participant_diet,
       p.allergens AS participant_allergens,
       d.id AS dish_id,
       d.name AS dish_name,
       d.veg_type,
       d.jain_friendly,
       d.spice_level,
       d.allergens,
       d.price AS unit_price,
       d.prep_minutes,
       gi.quantity
     FROM group_order_items gi
     JOIN group_participants p ON p.id = gi.participant_id
     JOIN dishes d ON d.id = gi.dish_id
     WHERE gi.group_id = $1
     ORDER BY p.is_host DESC, gi.created_at ASC`,
    [group.id]
  );

  const distanceKm = haversineDistanceKm(
    group.host_lat,
    group.host_lng,
    group.restaurant_lat,
    group.restaurant_lng
  );
  const maxPrep = itemsRes.rows.length
    ? Math.max(...itemsRes.rows.map((i) => i.prep_minutes))
    : 20;
  const etaMinutes = estimateDeliveryMinutes(maxPrep, distanceKm);

  const items = itemsRes.rows.map((row) => {
    const hostSafety = evaluateDishSafety(
      {
        id: row.dish_id,
        name: row.dish_name,
        veg_type: row.veg_type,
        jain_friendly: row.jain_friendly,
        allergens: row.allergens,
      },
      { diet: group.host_diet, allergens: group.host_allergens }
    );
    return {
      item_id: row.id,
      participant_id: row.participant_id,
      participant_name: row.participant_name,
      participant_is_host: row.participant_is_host,
      dish_id: row.dish_id,
      dish_name: row.dish_name,
      veg_type: row.veg_type,
      jain_friendly: row.jain_friendly,
      spice_level: row.spice_level,
      allergens: row.allergens,
      unit_price: row.unit_price,
      quantity: row.quantity,
      line_total: row.unit_price * row.quantity,
      host_safety_warning:
        !row.participant_is_host && !hostSafety.safe
          ? hostSafety.reasons.join("; ")
          : null,
    };
  });

  const pricing = calculateOrderPricing(items);
  const subtotalByParticipant = new Map<string, number>();
  for (const item of items) {
    subtotalByParticipant.set(
      item.participant_id,
      (subtotalByParticipant.get(item.participant_id) ?? 0) + item.line_total
    );
  }

  // Split delivery fee & GST proportionally across participants with items.
  const participants = participantsRes.rows.map((p) => {
    const sub = subtotalByParticipant.get(p.id) ?? 0;
    const shareRatio = pricing.subtotal > 0 ? sub / pricing.subtotal : 0;
    const estimatedShare = Math.round(pricing.total * shareRatio);
    return {
      participant_id: p.id,
      display_name: p.display_name,
      diet: p.diet,
      allergens: p.allergens ?? [],
      is_host: p.is_host,
      subtotal: sub,
      estimated_total_share: estimatedShare,
      item_count: items
        .filter((i) => i.participant_id === p.id)
        .reduce((sum, i) => sum + i.quantity, 0),
    };
  });

  const sanitizedDesc = sanitizeMerchantText(group.restaurant_description);

  const isExpired =
    (group.status === "OPEN" || group.status === "LOCKED") &&
    group.expires_at.getTime() <= Date.now();

  // Never expose Host's street address to anonymous/guest participants.
  return {
    id: group.id,
    title: group.title,
    status: group.status,
    is_expired: isExpired,
    order_id: group.order_id,
    host_name: group.host_name.split(" ")[0],
    delivery_address: me?.is_host ? group.host_address : null,
    expires_at: group.expires_at.toISOString(),
    restaurant: {
      id: group.restaurant_id,
      name: group.restaurant_name,
      city: group.restaurant_city,
      cuisine: group.restaurant_cuisine,
      description: sanitizedDesc.text,
      rating: group.restaurant_rating,
      is_open: group.restaurant_is_open,
      eta_minutes: etaMinutes,
    },
    participants,
    items,
    item_count: items.reduce((s, i) => s + i.quantity, 0),
    subtotal: pricing.subtotal,
    delivery_fee: pricing.delivery_fee,
    taxes: pricing.taxes,
    total: pricing.total,
    exceeds_high_value_threshold: pricing.exceeds_high_value_threshold,
    me: me
      ? {
          participant_id: me.participant_id,
          display_name: me.display_name,
          diet: me.diet,
          allergens: me.allergens,
          is_host: me.is_host,
        }
      : null,
  };
}

export async function getGroupMenuForParticipant(
  groupId: string,
  participant: GroupParticipantContext | null
) {
  const group = await fetchGroupRow(groupId);
  const dishRes = await query<{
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
  }>(
    "SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY rating DESC, price ASC, id ASC",
    [group.restaurant_id]
  );

  return {
    restaurant_id: group.restaurant_id,
    restaurant_is_open: group.restaurant_is_open,
    dishes: dishRes.rows.map((d) => {
      const safety = participant
        ? evaluateDishSafety(d, {
            diet: participant.diet,
            allergens: participant.allergens,
          })
        : { safe: true, reasons: [] as string[] };
      return {
        ...d,
        safe_for_me: safety.safe,
        safety_reasons: safety.reasons,
      };
    }),
  };
}

export async function listHostGroupOrders(host: UserProfile) {
  const res = await query<{
    id: string;
    title: string;
    status: GroupOrderStatus;
    restaurant_id: string;
    restaurant_name: string;
    restaurant_city: string;
    order_id: string | null;
    expires_at: Date;
    created_at: Date;
    participant_count: string;
    item_count: string;
    subtotal: string;
  }>(
    `SELECT
       g.id,
       g.title,
       g.status,
       g.restaurant_id,
       r.name AS restaurant_name,
       r.city AS restaurant_city,
       g.order_id,
       g.expires_at,
       g.created_at,
       COUNT(DISTINCT p.id)::text AS participant_count,
       COALESCE(SUM(gi.quantity), 0)::text AS item_count,
       COALESCE(SUM(gi.quantity * d.price), 0)::text AS subtotal
     FROM group_orders g
     JOIN restaurants r ON r.id = g.restaurant_id
     LEFT JOIN group_participants p ON p.group_id = g.id
     LEFT JOIN group_order_items gi ON gi.group_id = g.id AND gi.participant_id = p.id
     LEFT JOIN dishes d ON d.id = gi.dish_id
     WHERE g.host_user_id = $1
     GROUP BY g.id, r.name, r.city
     ORDER BY
       CASE WHEN g.status IN ('OPEN', 'LOCKED') AND g.expires_at > NOW() THEN 0 ELSE 1 END ASC,
       g.created_at DESC
     LIMIT 20`,
    [host.id]
  );

  const now = Date.now();
  return res.rows.map((row) => {
    const isExpired =
      (row.status === "OPEN" || row.status === "LOCKED") &&
      row.expires_at.getTime() <= now;
    const subtotal = Number(row.subtotal);
    const pricing = calculateOrderPricing(
      subtotal > 0 ? [{ unit_price: subtotal, quantity: 1 }] : []
    );
    return {
      id: row.id,
      title: row.title,
      status: isExpired ? ("CANCELLED" as GroupOrderStatus) : row.status,
      is_expired: isExpired,
      restaurant_id: row.restaurant_id,
      restaurant_name: row.restaurant_name,
      restaurant_city: row.restaurant_city,
      order_id: row.order_id,
      expires_at: row.expires_at.toISOString(),
      created_at: row.created_at.toISOString(),
      participant_count: Number(row.participant_count),
      item_count: Number(row.item_count),
      total: pricing.total,
      share_path: `/group/${row.id}`,
    };
  });
}

export async function addGroupItem(
  groupId: string,
  participant: GroupParticipantContext,
  dishIdRaw: string,
  quantity = 1
) {
  const group = await fetchGroupRow(groupId);
  if (group.expires_at.getTime() <= Date.now()) {
    throw new AppError(
      409,
      "CONFIRMATION_EXPIRED",
      "This group order link has expired and can no longer be edited."
    );
  }
  if (group.status !== "OPEN") {
    throw new AppError(
      409,
      "CONFLICT",
      `Group order is ${group.status} and cannot be edited right now.`
    );
  }
  if (!group.restaurant_is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${group.restaurant_name} is currently closed and cannot take orders.`
    );
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY_PER_ITEM) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Quantity must be an integer between 1 and ${MAX_QTY_PER_ITEM}.`
    );
  }

  const dishId = dishIdRaw.trim().toUpperCase();
  const dishRes = await query<{
    id: string;
    restaurant_id: string;
    name: string;
    veg_type: VegType;
    jain_friendly: boolean;
    allergens: string[];
    price: number;
  }>(
    "SELECT id, restaurant_id, name, veg_type, jain_friendly, allergens, price FROM dishes WHERE UPPER(id) = $1",
    [dishId]
  );
  const dish = dishRes.rows[0];
  if (!dish || dish.restaurant_id !== group.restaurant_id) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Dish "${dishIdRaw}" is not on ${group.restaurant_name}'s menu.`
    );
  }

  // Enforce THAT participant's own diet & allergen guardrails in code!
  const safety = evaluateDishSafety(dish, {
    diet: participant.diet,
    allergens: participant.allergens,
  });
  if (!safety.safe) {
    throw new AppError(
      422,
      !safety.allergenOk ? "ALLERGEN_VIOLATION" : "DIET_VIOLATION",
      `Blocked "${dish.name}" for ${participant.display_name}: ${safety.reasons.join("; ")}.`,
      {
        dish_id: dish.id,
        violations: safety.reasons,
      }
    );
  }

  await query(
    `INSERT INTO group_order_items (id, group_id, participant_id, dish_id, quantity)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (group_id, participant_id, dish_id) DO UPDATE SET
       quantity = LEAST(${MAX_QTY_PER_ITEM}, group_order_items.quantity + EXCLUDED.quantity),
       updated_at = NOW()`,
    [crypto.randomUUID(), group.id, participant.participant_id, dish.id, quantity]
  );

  notifyGroup(group.id);
  return getGroupOrderView(group.id, participant);
}

export async function updateGroupItemQuantity(
  groupId: string,
  participant: GroupParticipantContext,
  itemId: string,
  quantity: number
) {
  const group = await fetchGroupRow(groupId);
  if (group.expires_at.getTime() <= Date.now()) {
    throw new AppError(
      409,
      "CONFIRMATION_EXPIRED",
      "This group order link has expired."
    );
  }
  if (group.status !== "OPEN") {
    throw new AppError(
      409,
      "CONFLICT",
      `Group order is ${group.status} and cannot be edited.`
    );
  }
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QTY_PER_ITEM) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Quantity must be an integer between 0 and ${MAX_QTY_PER_ITEM}.`
    );
  }

  if (quantity === 0) {
    return removeGroupItem(groupId, participant, itemId);
  }

  const itemRes = await query<{ id: string; participant_id: string }>(
    "SELECT id, participant_id FROM group_order_items WHERE id = $1 AND group_id = $2",
    [itemId, group.id]
  );
  const item = itemRes.rows[0];
  if (!item) {
    throw new AppError(404, "NOT_FOUND", "Item not found in group order.");
  }
  if (!participant.is_host && item.participant_id !== participant.participant_id) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "You can only edit your own items in this group order."
    );
  }

  await query(
    "UPDATE group_order_items SET quantity = $2, updated_at = NOW() WHERE id = $1",
    [item.id, quantity]
  );
  notifyGroup(group.id);
  return getGroupOrderView(group.id, participant);
}

export async function removeGroupItem(
  groupId: string,
  participant: GroupParticipantContext,
  itemId: string
) {
  const group = await fetchGroupRow(groupId);
  if (group.status !== "OPEN") {
    throw new AppError(
      409,
      "CONFLICT",
      `Group order is ${group.status} and items cannot be removed.`
    );
  }

  const itemRes = await query<{ id: string; participant_id: string }>(
    "SELECT id, participant_id FROM group_order_items WHERE id = $1 AND group_id = $2",
    [itemId, group.id]
  );
  const item = itemRes.rows[0];
  if (!item) {
    throw new AppError(404, "NOT_FOUND", "Item not found in group order.");
  }
  if (!participant.is_host && item.participant_id !== participant.participant_id) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "You can only remove your own items from this group order."
    );
  }

  await query("DELETE FROM group_order_items WHERE id = $1", [item.id]);
  notifyGroup(group.id);
  return getGroupOrderView(group.id, participant);
}

export async function setGroupLockState(
  host: UserProfile,
  groupId: string,
  locked: boolean
) {
  const group = await fetchGroupRow(groupId);
  if (group.host_user_id !== host.id) {
    throw new AppError(403, "FORBIDDEN", "Only the host can lock or unlock this group order.");
  }
  if (group.status === "ORDERED" || group.status === "CANCELLED") {
    throw new AppError(
      409,
      "CONFLICT",
      `Cannot change lock state for a ${group.status} group order.`
    );
  }
  if (locked && group.expires_at.getTime() <= Date.now()) {
    throw new AppError(
      409,
      "CONFIRMATION_EXPIRED",
      "This group order link has expired."
    );
  }

  const nextStatus: GroupOrderStatus = locked ? "LOCKED" : "OPEN";
  await withTransaction(async (client) => {
    if (!locked && group.confirmation_id) {
      await client.query(
        `UPDATE order_confirmations SET invalidated_at = NOW() WHERE id = $1 AND used_at IS NULL`,
        [group.confirmation_id]
      );
    }
    await client.query(
      `UPDATE group_orders
       SET status = $2,
           confirmation_id = CASE WHEN $2 = 'OPEN' THEN NULL ELSE confirmation_id END,
           updated_at = NOW()
       WHERE id = $1`,
      [group.id, nextStatus]
    );
  });

  notifyGroup(group.id);
  const hostParticipant = await resolveGroupParticipant(group.id, host, null);
  return getGroupOrderView(group.id, hostParticipant);
}

export async function cancelGroupOrder(host: UserProfile, groupId: string) {
  const group = await fetchGroupRow(groupId);
  if (group.host_user_id !== host.id) {
    throw new AppError(403, "FORBIDDEN", "Only the host can cancel this group order.");
  }
  if (group.status === "ORDERED") {
    throw new AppError(
      409,
      "CONFLICT",
      "This group order has already been placed. Cancel it from the Orders tab instead."
    );
  }
  if (group.status === "CANCELLED") {
    const hostParticipant = await resolveGroupParticipant(group.id, host, null);
    return getGroupOrderView(group.id, hostParticipant);
  }

  await withTransaction(async (client) => {
    if (group.confirmation_id) {
      await client.query(
        `UPDATE order_confirmations SET invalidated_at = NOW() WHERE id = $1 AND used_at IS NULL`,
        [group.confirmation_id]
      );
    }
    await client.query(
      `UPDATE group_orders
       SET status = 'CANCELLED',
           confirmation_id = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [group.id]
    );
  });

  notifyGroup(group.id);
  const hostParticipant = await resolveGroupParticipant(group.id, host, null);
  return getGroupOrderView(group.id, hostParticipant);
}

export async function previewGroupCheckout(host: UserProfile, groupId: string) {
  const group = await fetchGroupRow(groupId);
  if (group.host_user_id !== host.id) {
    throw new AppError(403, "FORBIDDEN", "Only the host can check out a group order.");
  }
  if (group.status === "ORDERED" || group.status === "CANCELLED") {
    throw new AppError(409, "CONFLICT", `Group order is already ${group.status}.`);
  }
  if (group.expires_at.getTime() <= Date.now()) {
    throw new AppError(
      409,
      "CONFIRMATION_EXPIRED",
      "This group order link has expired."
    );
  }
  if (!group.restaurant_is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${group.restaurant_name} is currently closed and cannot take orders.`
    );
  }

  const hostParticipant = await resolveGroupParticipant(group.id, host, null);
  const view = await getGroupOrderView(group.id, hostParticipant);
  if (view.items.length === 0) {
    throw new AppError(400, "EMPTY_CART", "No items have been added to this group order yet.");
  }

  const cartHash = computeCartHash(
    view.items.map((i) => ({
      dish_id: i.dish_id,
      restaurant_id: group.restaurant_id,
      quantity: i.quantity,
      unit_price: i.unit_price,
    })),
    host.address
  );
  const confirmationId = generateConfirmationId();
  const expiresAt = new Date(
    Date.now() + config.confirmationTtlMinutes * 60 * 1000
  );
  const requiresHighValue = view.total > HIGH_VALUE_THRESHOLD_INR;

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO order_confirmations (
         id, user_id, cart_hash, delivery_address,
         subtotal, delivery_fee, taxes, total, eta_minutes,
         requires_high_value_confirm, expires_at
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        confirmationId,
        host.id,
        cartHash,
        host.address,
        view.subtotal,
        view.delivery_fee,
        view.taxes,
        view.total,
        view.restaurant.eta_minutes,
        requiresHighValue,
        expiresAt,
      ]
    );
    await client.query(
      `UPDATE group_orders SET status = 'LOCKED', confirmation_id = $2, updated_at = NOW() WHERE id = $1`,
      [group.id, confirmationId]
    );
  });

  notifyGroup(group.id);
  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    delivery_address: host.address,
    subtotal: view.subtotal,
    delivery_fee: view.delivery_fee,
    taxes: view.taxes,
    total: view.total,
    requires_high_value_confirm: requiresHighValue,
    high_value_threshold_inr: HIGH_VALUE_THRESHOLD_INR,
    group_warnings: view.items
      .filter((i) => i.host_safety_warning)
      .map(
        (i) =>
          `${i.participant_name}'s item "${i.dish_name}": ${i.host_safety_warning}`
      ),
  };
}

export async function placeGroupOrder(
  host: UserProfile,
  groupId: string,
  confirmationId: string,
  confirmHighValue = false
) {
  const group = await fetchGroupRow(groupId);
  if (group.host_user_id !== host.id) {
    throw new AppError(403, "FORBIDDEN", "Only the host can place this group order.");
  }
  if (group.status === "ORDERED") {
    throw new AppError(409, "CONFLICT", "This group order has already been placed.");
  }
  if (!group.restaurant_is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${group.restaurant_name} is currently closed.`
    );
  }
  if (!confirmationId || confirmationId !== group.confirmation_id) {
    throw new AppError(
      400,
      "CONFIRMATION_INVALID",
      "Invalid or outdated group confirmation_id. Preview checkout again."
    );
  }

  const hostParticipant = await resolveGroupParticipant(group.id, host, null);
  const view = await getGroupOrderView(group.id, hostParticipant);
  if (view.items.length === 0) {
    throw new AppError(400, "EMPTY_CART", "Group order has no items.");
  }

  const result = await withTransaction(async (client) => {
    const confRes = await client.query<{
      id: string;
      user_id: string;
      cart_hash: string;
      delivery_address: string;
      total: number;
      requires_high_value_confirm: boolean;
      expires_at: Date;
      used_at: Date | null;
      invalidated_at: Date | null;
    }>("SELECT * FROM order_confirmations WHERE id = $1 FOR UPDATE", [
      confirmationId,
    ]);
    const conf = confRes.rows[0];
    if (!conf || conf.user_id !== host.id) {
      throw new AppError(400, "CONFIRMATION_INVALID", "Invalid confirmation_id.");
    }
    if (conf.used_at) {
      throw new AppError(409, "CONFIRMATION_ALREADY_USED", "Confirmation already used.");
    }
    if (conf.invalidated_at || conf.expires_at.getTime() <= Date.now()) {
      throw new AppError(409, "CONFIRMATION_EXPIRED", "Confirmation expired.");
    }

    const currentHash = computeCartHash(
      view.items.map((i) => ({
        dish_id: i.dish_id,
        restaurant_id: group.restaurant_id,
        quantity: i.quantity,
        unit_price: i.unit_price,
      })),
      host.address
    );
    if (currentHash !== conf.cart_hash) {
      throw new AppError(
        409,
        "CART_CHANGED_AFTER_PREVIEW",
        "Group items changed after checkout preview. Preview again."
      );
    }

    if (
      (conf.requires_high_value_confirm || view.total > HIGH_VALUE_THRESHOLD_INR) &&
      !confirmHighValue
    ) {
      throw new AppError(
        409,
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Group order total ₹${view.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Confirm the high-value total to place this order.`
      );
    }

    const now = new Date();
    const orderId = generateOrderId();
    const initialHistory: StatusHistoryEntry[] = [
      {
        status: "PLACED",
        at: now.toISOString(),
        note: `Group order "${group.title}" (${view.participants.length} people) received by Twiggy`,
      },
    ];

    await client.query(
      "UPDATE order_confirmations SET used_at = $2 WHERE id = $1",
      [conf.id, now]
    );
    await client.query(
      `INSERT INTO orders (
         id, user_id, confirmation_id, status, delivery_address,
         subtotal, delivery_fee, taxes, total, eta_minutes,
         status_history, placed_at, updated_at
       )
       VALUES ($1,$2,$3,'PLACED',$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$11)`,
      [
        orderId,
        host.id,
        conf.id,
        conf.delivery_address,
        view.subtotal,
        view.delivery_fee,
        view.taxes,
        view.total,
        view.restaurant.eta_minutes,
        JSON.stringify(initialHistory),
        now,
      ]
    );

    for (const item of view.items) {
      await client.query(
        `INSERT INTO order_items (
           id, order_id, dish_id, dish_name, restaurant_id, restaurant_name, unit_price, quantity
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          crypto.randomUUID(),
          orderId,
          item.dish_id,
          `${item.dish_name} [${item.participant_name}]`,
          group.restaurant_id,
          group.restaurant_name,
          item.unit_price,
          item.quantity,
        ]
      );
    }

    await client.query(
      "UPDATE group_orders SET status = 'ORDERED', order_id = $2, updated_at = NOW() WHERE id = $1",
      [group.id, orderId]
    );

    return { order_id: orderId, total: view.total, status: "PLACED" };
  });

  notifyGroup(group.id);
  return result;
}
