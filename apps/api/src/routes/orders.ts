import { Router } from "express";
import { z } from "zod";
import type { OrderStatus } from "../domain/constants.js";
import { requireAuth } from "../middleware/auth.js";
import {
  cancelOrder,
  listOrders,
  placeOrder,
  previewOrder,
  trackOrder,
} from "../services/orderService.js";

export const ordersRouter = Router();

ordersRouter.use(requireAuth);

const placeOrderSchema = z.object({
  confirmation_id: z.string().min(1),
  confirm_high_value: z.boolean().optional().default(false),
});

const cancelOrderSchema = z.object({
  reason: z.string().max(300).optional(),
});

ordersRouter.post("/preview", async (req, res, next) => {
  try {
    const preview = await previewOrder(req.user!);
    res.status(201).json(preview);
  } catch (err) {
    next(err);
  }
});

ordersRouter.post("/", async (req, res, next) => {
  try {
    const body = placeOrderSchema.parse(req.body);
    const order = await placeOrder(
      req.user!,
      body.confirmation_id,
      body.confirm_high_value
    );
    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
});

ordersRouter.get("/", async (req, res, next) => {
  try {
    const orders = await listOrders(req.user!);
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

ordersRouter.get("/:id", async (req, res, next) => {
  try {
    const order = await trackOrder(req.user!, String(req.params.id));
    res.json(order);
  } catch (err) {
    next(err);
  }
});

/**
 * SSE stream for live order lifecycle updates (G3).
 * Consumed via fetch() + ReadableStream so Authorization: Bearer <token> stays in headers.
 */
ordersRouter.get("/:id/stream", async (req, res, next) => {
  const orderId = String(req.params.id);
  const user = req.user!;

  try {
    const initial = await trackOrder(user, orderId);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent("status", initial);

    if (initial.status === "DELIVERED" || initial.status === "CANCELLED") {
      sendEvent("done", initial);
      res.end();
      return;
    }

    let lastStatus: OrderStatus = initial.status;
    let closed = false;

    const interval = setInterval(async () => {
      if (closed) return;
      try {
        const latest = await trackOrder(user, orderId);
        if (latest.status !== lastStatus) {
          lastStatus = latest.status;
          sendEvent("status", latest);
        } else {
          sendEvent("heartbeat", {
            order_id: latest.order_id,
            status: latest.status,
            eta_remaining_minutes: latest.eta_remaining_minutes,
          });
        }
        if (latest.status === "DELIVERED" || latest.status === "CANCELLED") {
          sendEvent("done", latest);
          closed = true;
          clearInterval(interval);
          res.end();
        }
      } catch (err) {
        sendEvent("error", { message: (err as Error).message });
        closed = true;
        clearInterval(interval);
        res.end();
      }
    }, 3000);

    req.on("close", () => {
      closed = true;
      clearInterval(interval);
    });
  } catch (err) {
    next(err);
  }
});

ordersRouter.post("/:id/cancel", async (req, res, next) => {
  try {
    const body = cancelOrderSchema.parse(req.body ?? {});
    const order = await cancelOrder(
      req.user!,
      String(req.params.id),
      body.reason
    );
    res.json(order);
  } catch (err) {
    next(err);
  }
});
