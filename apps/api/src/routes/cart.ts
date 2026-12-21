import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import {
  addToCart,
  clearCart,
  getCartForUser,
  removeFromCart,
  updateCartItemQuantity,
} from "../services/cartService.js";

export const cartRouter = Router();

cartRouter.use(requireAuth);

const addItemSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(50).default(1),
});

const updateItemSchema = z.object({
  quantity: z.coerce.number().int().min(0).max(50),
});

cartRouter.get("/", async (req, res, next) => {
  try {
    const cart = await getCartForUser(req.user!);
    res.json(cart);
  } catch (err) {
    next(err);
  }
});

cartRouter.post("/items", async (req, res, next) => {
  try {
    const body = addItemSchema.parse(req.body);
    const cart = await addToCart(req.user!, body.dish_id, body.quantity);
    res.status(201).json(cart);
  } catch (err) {
    next(err);
  }
});

cartRouter.patch("/items/:dishId", async (req, res, next) => {
  try {
    const body = updateItemSchema.parse(req.body);
    const cart = await updateCartItemQuantity(
      req.user!,
      String(req.params.dishId),
      body.quantity
    );
    res.json(cart);
  } catch (err) {
    next(err);
  }
});

cartRouter.delete("/items/:dishId", async (req, res, next) => {
  try {
    const cart = await removeFromCart(req.user!, String(req.params.dishId));
    res.json(cart);
  } catch (err) {
    next(err);
  }
});

cartRouter.delete("/", async (req, res, next) => {
  try {
    const cart = await clearCart(req.user!);
    res.json(cart);
  } catch (err) {
    next(err);
  }
});
