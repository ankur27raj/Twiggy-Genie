import { Router, type Request } from "express";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { optionalAuth, requireAuth } from "../middleware/auth.js";
import {
  addGroupItem,
  cancelGroupOrder,
  createGroupOrder,
  getGroupMenuForParticipant,
  getGroupOrderView,
  joinGroupOrder,
  listHostGroupOrders,
  placeGroupOrder,
  previewGroupCheckout,
  removeGroupItem,
  resolveGroupParticipant,
  setGroupLockState,
  subscribeToGroup,
  updateGroupItemQuantity,
} from "../services/groupOrderService.js";

export const groupOrdersRouter = Router();

function extractGuestToken(req: Request): string | null {
  const custom = req.headers["x-group-token"];
  if (typeof custom === "string" && custom.trim()) {
    return custom.trim();
  }
  const auth = req.headers.authorization;
  if (auth && /^Bearer\s+twg_grp_/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, "").trim();
  }
  return null;
}

const createGroupSchema = z.object({
  restaurant_id: z.string().min(1),
  title: z.string().max(80).optional(),
  expires_in_minutes: z.coerce.number().int().min(15).max(480).optional(),
});

const joinSchema = z.object({
  display_name: z.string().min(1).max(40),
  diet: z.string().default("veg"),
  allergens: z.array(z.string()).default([]),
});

const addItemSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(50).default(1),
});

const lockSchema = z.object({
  locked: z.boolean(),
});

const placeSchema = z.object({
  confirmation_id: z.string().min(1),
  confirm_high_value: z.boolean().optional().default(false),
});

groupOrdersRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const groups = await listHostGroupOrders(req.user!);
    res.json({ groups });
  } catch (err) {
    next(err);
  }
});

groupOrdersRouter.post("/", requireAuth, async (req, res, next) => {
  try {
    const body = createGroupSchema.parse(req.body);
    const result = await createGroupOrder(
      req.user!,
      body.restaurant_id,
      body.title,
      body.expires_in_minutes
    );
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

groupOrdersRouter.get("/:id", optionalAuth, async (req, res, next) => {
  try {
    const groupId = String(req.params.id);
    const me = await resolveGroupParticipant(
      groupId,
      req.user,
      extractGuestToken(req)
    );
    const group = await getGroupOrderView(groupId, me);
    res.json({ group });
  } catch (err) {
    next(err);
  }
});

groupOrdersRouter.get("/:id/menu", optionalAuth, async (req, res, next) => {
  try {
    const groupId = String(req.params.id);
    const me = await resolveGroupParticipant(
      groupId,
      req.user,
      extractGuestToken(req)
    );
    const menu = await getGroupMenuForParticipant(groupId, me);
    res.json(menu);
  } catch (err) {
    next(err);
  }
});

groupOrdersRouter.post("/:id/join", async (req, res, next) => {
  try {
    const body = joinSchema.parse(req.body);
    const result = await joinGroupOrder(String(req.params.id), body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

groupOrdersRouter.post("/:id/items", optionalAuth, async (req, res, next) => {
  try {
    const groupId = String(req.params.id);
    const me = await resolveGroupParticipant(
      groupId,
      req.user,
      extractGuestToken(req)
    );
    if (!me) {
      throw new AppError(
        401,
        "UNAUTHORIZED",
        "Join this group order first to add items."
      );
    }
    const body = addItemSchema.parse(req.body);
    const group = await addGroupItem(groupId, me, body.dish_id, body.quantity);
    res.status(201).json({ group });
  } catch (err) {
    next(err);
  }
});

const updateItemQtySchema = z.object({
  quantity: z.coerce.number().int().min(0).max(50),
});

groupOrdersRouter.patch(
  "/:id/items/:itemId",
  optionalAuth,
  async (req, res, next) => {
    try {
      const groupId = String(req.params.id);
      const me = await resolveGroupParticipant(
        groupId,
        req.user,
        extractGuestToken(req)
      );
      if (!me) {
        throw new AppError(401, "UNAUTHORIZED", "Missing participant token.");
      }
      const body = updateItemQtySchema.parse(req.body);
      const group = await updateGroupItemQuantity(
        groupId,
        me,
        String(req.params.itemId),
        body.quantity
      );
      res.json({ group });
    } catch (err) {
      next(err);
    }
  }
);

groupOrdersRouter.delete(
  "/:id/items/:itemId",
  optionalAuth,
  async (req, res, next) => {
    try {
      const groupId = String(req.params.id);
      const me = await resolveGroupParticipant(
        groupId,
        req.user,
        extractGuestToken(req)
      );
      if (!me) {
        throw new AppError(401, "UNAUTHORIZED", "Missing participant token.");
      }
      const group = await removeGroupItem(
        groupId,
        me,
        String(req.params.itemId)
      );
      res.json({ group });
    } catch (err) {
      next(err);
    }
  }
);

groupOrdersRouter.post("/:id/lock", requireAuth, async (req, res, next) => {
  try {
    const body = lockSchema.parse(req.body);
    const group = await setGroupLockState(
      req.user!,
      String(req.params.id),
      body.locked
    );
    res.json({ group });
  } catch (err) {
    next(err);
  }
});

groupOrdersRouter.post("/:id/cancel", requireAuth, async (req, res, next) => {
  try {
    const group = await cancelGroupOrder(req.user!, String(req.params.id));
    res.json({ group });
  } catch (err) {
    next(err);
  }
});

groupOrdersRouter.post("/:id/checkout", requireAuth, async (req, res, next) => {
  try {
    const preview = await previewGroupCheckout(
      req.user!,
      String(req.params.id)
    );
    res.status(201).json(preview);
  } catch (err) {
    next(err);
  }
});

groupOrdersRouter.post("/:id/place", requireAuth, async (req, res, next) => {
  try {
    const body = placeSchema.parse(req.body);
    const order = await placeGroupOrder(
      req.user!,
      String(req.params.id),
      body.confirmation_id,
      body.confirm_high_value
    );
    res.status(201).json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * Real-time SSE updates whenever any participant joins, adds/removes items, locks, or places the order.
 */
groupOrdersRouter.get("/:id/stream", optionalAuth, async (req, res, next) => {
  const groupId = String(req.params.id);
  const guestToken = extractGuestToken(req);

  try {
    const me = await resolveGroupParticipant(groupId, req.user, guestToken);
    const initial = await getGroupOrderView(groupId, me);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent("group", initial);

    const unsubscribe = subscribeToGroup(groupId, () => {
      void getGroupOrderView(groupId, me)
        .then((latest) => {
          sendEvent("group", latest);
          if (latest.status === "ORDERED" || latest.status === "CANCELLED") {
            sendEvent("done", latest);
          }
        })
        .catch(() => {
          // ignore transient errors
        });
    });

    const heartbeat = setInterval(() => {
      res.write(": keepalive\n\n");
    }, 20_000);

    req.on("close", () => {
      unsubscribe();
      clearInterval(heartbeat);
    });
  } catch (err) {
    next(err);
  }
});
