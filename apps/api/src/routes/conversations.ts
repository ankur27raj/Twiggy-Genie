import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import {
  appendConversationMessages,
  deleteConversation,
  getConversation,
  listConversations,
} from "../services/conversationService.js";

export const conversationsRouter = Router();

conversationsRouter.use(requireAuth);

const messageSchema = z.object({
  id: z.string().min(1).max(128),
  role: z.enum(["user", "assistant"]),
  content: z.string().max(20000),
  tool_events: z.array(z.unknown()).optional(),
  latency_ms: z.number().nullable().optional(),
  tool_calls: z.number().int().nullable().optional(),
  error: z.string().nullable().optional(),
});

const appendSchema = z.object({
  title: z.string().max(120).optional(),
  messages: z.array(messageSchema).min(1).max(50),
});

conversationsRouter.get("/", async (req, res, next) => {
  try {
    const conversations = await listConversations(req.user!);
    res.json({ conversations });
  } catch (err) {
    next(err);
  }
});

conversationsRouter.get("/:id", async (req, res, next) => {
  try {
    const conversation = await getConversation(
      req.user!,
      String(req.params.id)
    );
    res.json(conversation);
  } catch (err) {
    next(err);
  }
});

conversationsRouter.post("/:id/messages", async (req, res, next) => {
  try {
    const body = appendSchema.parse(req.body);
    const conversation = await appendConversationMessages(
      req.user!,
      String(req.params.id),
      body.messages,
      body.title
    );
    res.status(201).json({ conversation });
  } catch (err) {
    next(err);
  }
});

conversationsRouter.delete("/:id", async (req, res, next) => {
  try {
    await deleteConversation(req.user!, String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
