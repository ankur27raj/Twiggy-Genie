import { query, withTransaction } from "../db/pool.js";
import { AppError } from "../lib/errors.js";
import type { UserProfile } from "./authService.js";

export interface ConversationSummary {
  id: string;
  title: string;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export interface ConversationMessageInput {
  id: string;
  role: "user" | "assistant";
  content: string;
  tool_events?: unknown[];
  latency_ms?: number | null;
  tool_calls?: number | null;
  error?: string | null;
}

export interface ConversationMessageView {
  id: string;
  seq: number;
  role: "user" | "assistant";
  content: string;
  tool_events: unknown[];
  latency_ms: number | null;
  tool_calls: number | null;
  error: string | null;
  created_at: string;
}

interface ConvSummaryRow {
  id: string;
  title: string;
  message_count: string;
  created_at: Date;
  updated_at: Date;
}

interface ConvMessageRow {
  id: string;
  seq: string;
  role: "user" | "assistant";
  content: string;
  tool_events: unknown[];
  latency_ms: number | null;
  tool_calls: number | null;
  error: string | null;
  created_at: Date;
}

function deriveTitle(messages: readonly ConversationMessageInput[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser) return "New conversation";
  const cleaned = firstUser.content.trim().replace(/\s+/g, " ");
  if (!cleaned) return "New conversation";
  return cleaned.length > 60 ? `${cleaned.slice(0, 60)}…` : cleaned;
}

export async function listConversations(
  user: UserProfile
): Promise<ConversationSummary[]> {
  const res = await query<ConvSummaryRow>(
    `SELECT
       c.id,
       c.title,
       COUNT(m.id)::text AS message_count,
       c.created_at,
       c.updated_at
     FROM conversations c
     LEFT JOIN conversation_messages m ON m.conversation_id = c.id
     WHERE c.user_id = $1
     GROUP BY c.id
     ORDER BY c.updated_at DESC
     LIMIT 50`,
    [user.id]
  );

  return res.rows.map((row) => ({
    id: row.id,
    title: row.title,
    message_count: Number(row.message_count),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  }));
}

export async function getConversation(
  user: UserProfile,
  conversationId: string
): Promise<{
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: ConversationMessageView[];
}> {
  const convRes = await query<{
    id: string;
    user_id: string;
    title: string;
    created_at: Date;
    updated_at: Date;
  }>("SELECT id, user_id, title, created_at, updated_at FROM conversations WHERE id = $1", [
    conversationId,
  ]);
  const conv = convRes.rows[0];
  if (!conv || conv.user_id !== user.id) {
    throw new AppError(404, "NOT_FOUND", "Conversation not found.");
  }

  const msgRes = await query<ConvMessageRow>(
    `SELECT id, seq::text, role, content, tool_events, latency_ms, tool_calls, error, created_at
     FROM conversation_messages
     WHERE conversation_id = $1 AND user_id = $2
     ORDER BY seq ASC, created_at ASC, CASE WHEN role = 'user' THEN 0 ELSE 1 END ASC`,
    [conversationId, user.id]
  );

  return {
    id: conv.id,
    title: conv.title,
    created_at: conv.created_at.toISOString(),
    updated_at: conv.updated_at.toISOString(),
    messages: msgRes.rows.map((m) => ({
      id: m.id,
      seq: Number(m.seq),
      role: m.role,
      content: m.content,
      tool_events: Array.isArray(m.tool_events) ? m.tool_events : [],
      latency_ms: m.latency_ms,
      tool_calls: m.tool_calls,
      error: m.error,
      created_at: m.created_at.toISOString(),
    })),
  };
}

export async function appendConversationMessages(
  user: UserProfile,
  conversationId: string,
  messages: readonly ConversationMessageInput[],
  titleOverride?: string
): Promise<ConversationSummary> {
  if (messages.length === 0) {
    throw new AppError(400, "VALIDATION_ERROR", "At least one message is required.");
  }

  const title = (titleOverride?.trim() || deriveTitle(messages)).slice(0, 80);

  return withTransaction(async (client) => {
    const existing = await client.query<{ user_id: string; title: string }>(
      "SELECT user_id, title FROM conversations WHERE id = $1 FOR UPDATE",
      [conversationId]
    );

    if (existing.rows[0] && existing.rows[0].user_id !== user.id) {
      throw new AppError(404, "NOT_FOUND", "Conversation not found.");
    }

    if (!existing.rows[0]) {
      await client.query(
        `INSERT INTO conversations (id, user_id, title)
         VALUES ($1, $2, $3)`,
        [conversationId, user.id, title]
      );
    } else {
      await client.query(
        `UPDATE conversations SET updated_at = NOW() WHERE id = $1`,
        [conversationId]
      );
    }

    // Step timestamps monotonically (+1ms per message) AND rely on BIGSERIAL seq
    // so user/assistant turns are guaranteed to load in exact chronological order.
    const baseMs = Date.now();
    for (let idx = 0; idx < messages.length; idx += 1) {
      const msg = messages[idx];
      const msgTimestamp = new Date(baseMs + idx);
      await client.query(
        `INSERT INTO conversation_messages (
           id, conversation_id, user_id, role, content, tool_events, latency_ms, tool_calls, error, created_at
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)
         ON CONFLICT (id) DO UPDATE SET
           content = EXCLUDED.content,
           tool_events = EXCLUDED.tool_events,
           latency_ms = EXCLUDED.latency_ms,
           tool_calls = EXCLUDED.tool_calls,
           error = EXCLUDED.error
         WHERE conversation_messages.user_id = EXCLUDED.user_id`,
        [
          msg.id,
          conversationId,
          user.id,
          msg.role,
          msg.content,
          JSON.stringify(msg.tool_events ?? []),
          msg.latency_ms ?? null,
          msg.tool_calls ?? null,
          msg.error ?? null,
          msgTimestamp,
        ]
      );
    }

    const summaryRes = await client.query<ConvSummaryRow>(
      `SELECT
         c.id,
         c.title,
         COUNT(m.id)::text AS message_count,
         c.created_at,
         c.updated_at
       FROM conversations c
       LEFT JOIN conversation_messages m ON m.conversation_id = c.id
       WHERE c.id = $1 AND c.user_id = $2
       GROUP BY c.id`,
      [conversationId, user.id]
    );
    const row = summaryRes.rows[0];
    return {
      id: row.id,
      title: row.title,
      message_count: Number(row.message_count),
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString(),
    };
  });
}

export async function deleteConversation(
  user: UserProfile,
  conversationId: string
): Promise<void> {
  await query(
    "DELETE FROM conversations WHERE id = $1 AND user_id = $2",
    [conversationId, user.id]
  );
}
