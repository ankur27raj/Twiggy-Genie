import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  History,
  MessageSquare,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import type {
  CartView,
  ChatMessage,
  OrderView,
  ToolTraceEvent,
  UserProfile,
} from "../types";
import {
  AGENT_BASE_URL,
  deleteAgentSession,
  deleteConversation,
  fetchContext,
  getConversation,
  getStoredToken,
  listConversations,
  saveConversationMessages,
  type ContextInfo,
  type ConversationSummary,
} from "../lib/api";
import { streamSse } from "../lib/sse";
import { useVoiceInput, useVoiceOutput } from "../hooks/useVoice";
import { RichText } from "./RichText";
import { LiveOrderCard } from "./LiveOrderCard";

interface ChatPanelProps {
  user: UserProfile;
  agentStatus: "checking" | "ready" | "no_key" | "offline";
  activeOrder?: OrderView | null;
  onCartUpdated: (cart: CartView | null) => void;
  onOrderPlaced: (order: OrderView, fromChat?: boolean) => void;
  onOrderUpdated: (order: OrderView) => void;
  onOpenOrdersTab: () => void;
}

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function activeSessionKey(userId: string): string {
  return `twiggy_active_session_${userId}`;
}

function formatFriendlyChatError(raw: string): string {
  const low = raw.toLowerCase();
  if (raw.includes("429") || low.includes("resource_exhausted") || low.includes("quota")) {
    return "Genie is taking a quick breather — please try again in a few seconds.";
  }
  if (raw.includes("503") || low.includes("unavailable") || low.includes("overloaded")) {
    return "Genie is busy right now — please try again in a moment.";
  }
  if (low.includes("failed to fetch") || low.includes("networkerror")) {
    return "Couldn't reach Genie right now — please wait a moment and try again.";
  }
  return raw.length > 140
    ? "Genie ran into a hiccup — please try again."
    : raw;
}

export function ChatPanel({
  user,
  agentStatus,
  activeOrder,
  onCartUpdated,
  onOrderPlaced,
  onOrderUpdated,
  onOpenOrdersTab,
}: ChatPanelProps) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [sessionId, setSessionId] = useState<string>(() => makeId("sess"));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [suggestingNow, setSuggestingNow] = useState(false);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const voiceOut = useVoiceOutput();
  const voiceIn = useVoiceInput((transcript) => {
    setInput(transcript);
  });

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Load saved conversations from Neon Postgres on mount.
  // Respect the user's last active state (so New chat -> refresh stays on a clean New chat!).
  useEffect(() => {
    let active = true;
    setHistoryLoading(true);
    const savedActive = sessionStorage.getItem(activeSessionKey(user.id));

    void listConversations()
      .then(async (list) => {
        if (!active) return;
        setConversations(list);
        if (savedActive && savedActive !== "new" && list.some((c) => c.id === savedActive)) {
          const restored = await getConversation(savedActive);
          if (!active) return;
          setSessionId(restored.id);
          setMessages(restored.messages);
        }
      })
      .catch(() => {
        // Leave empty state on transient error
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id]);

  const starterPrompts = [
    `Order something spicy under ₹300 in 30 min`,
    `Kuch spicy ₹300 ke andar dikhao`,
    `Show my past orders`,
    `Something nice`,
  ];

  const handleNewChat = () => {
    if (isStreaming) {
      abortRef.current?.abort();
      setIsStreaming(false);
    }
    voiceOut.stop();
    voiceIn.stop();
    // Remember that user intentionally started a fresh chat (survives page refresh!)
    sessionStorage.setItem(activeSessionKey(user.id), "new");
    setSessionId(makeId("sess"));
    setMessages([]);
    setHistoryOpen(false);
  };

  const handleSelectConversation = async (conv: ConversationSummary) => {
    if (isStreaming) {
      abortRef.current?.abort();
      setIsStreaming(false);
    }
    try {
      const full = await getConversation(conv.id);
      sessionStorage.setItem(activeSessionKey(user.id), full.id);
      setSessionId(full.id);
      setMessages(full.messages);
      setHistoryOpen(false);
    } catch {
      // ignore
    }
  };

  const handleDeleteConversation = async (
    e: React.MouseEvent,
    convId: string
  ) => {
    e.stopPropagation();
    await Promise.allSettled([
      deleteConversation(convId),
      deleteAgentSession(convId),
    ]);
    setConversations((prev) => prev.filter((c) => c.id !== convId));
    if (convId === sessionId) {
      sessionStorage.setItem(activeSessionKey(user.id), "new");
      setSessionId(makeId("sess"));
      setMessages([]);
    }
  };

  // Fetch REAL-TIME IST + weather only when clicked (never shows a stale clock!)
  const handleSuggestForNow = async () => {
    if (isStreaming || suggestingNow) return;
    setSuggestingNow(true);
    try {
      const ctx = await fetchContext();
      const weatherPart =
        ctx.weather_available && ctx.temperature_c !== null && ctx.weather_condition
          ? `, ${ctx.temperature_c}°C ${ctx.weather_condition}`
          : "";
      const prompt = `Suggest a great food option for right now in ${ctx.city} (${ctx.time_of_day}, ${ctx.local_time}${weatherPart}). Put the best matching safe picks on top within my budget.`;
      await sendMessage(prompt, ctx);
    } catch {
      await sendMessage(
        `Suggest a great food option for right now in ${user.city} within my budget.`
      );
    } finally {
      setSuggestingNow(false);
    }
  };

  const sendMessage = async (textRaw: string, freshContext?: ContextInfo) => {
    const text = textRaw.trim();
    if (!text || isStreaming) return;
    const token = getStoredToken();
    if (!token) return;

    // Persist active conversation ID so page refresh returns to this exact chat.
    sessionStorage.setItem(activeSessionKey(user.id), sessionId);

    const userMsg: ChatMessage = {
      id: makeId("u"),
      role: "user",
      content: text,
    };
    const assistantId = makeId("a");
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      events: [],
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setInput("");
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    let finalAssistant: ChatMessage = { ...assistantMsg };
    const activeSessionId = sessionId;

    const patchAssistant = (updater: (m: ChatMessage) => ChatMessage) => {
      finalAssistant = updater(finalAssistant);
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? updater(m) : m))
      );
    };

    try {
      await streamSse(`${AGENT_BASE_URL}/chat/stream`, {
        method: "POST",
        token,
        body: {
          message: text,
          session_id: sessionId,
          context: freshContext
            ? {
                time_of_day: freshContext.time_of_day,
                local_time: freshContext.local_time,
                temperature_c: freshContext.temperature_c,
                weather_condition: freshContext.weather_condition,
                suggestion_hint: freshContext.suggestion_hint,
              }
            : undefined,
        },
        signal: controller.signal,
        onEvent: ({ event, data }) => {
          const payload = (data ?? {}) as Record<string, unknown>;
          if (event === "token") {
            const chunk = String(payload.text ?? "");
            patchAssistant((m) => ({ ...m, content: m.content + chunk }));
          } else if (
            event === "tool_call" ||
            event === "tool_result" ||
            event === "guardrail"
          ) {
            const traceEv: ToolTraceEvent = {
              id: makeId("ev"),
              kind: event,
              tool: payload.tool ? String(payload.tool) : undefined,
              args:
                payload.args && typeof payload.args === "object"
                  ? (payload.args as Record<string, unknown>)
                  : undefined,
              ok: typeof payload.ok === "boolean" ? payload.ok : undefined,
              summary: payload.summary ? String(payload.summary) : undefined,
              latency_ms:
                typeof payload.latency_ms === "number"
                  ? payload.latency_ms
                  : null,
              sanitized: Boolean(payload.sanitized),
              code: payload.code ? String(payload.code) : undefined,
              message: payload.message ? String(payload.message) : undefined,
            };
            patchAssistant((m) => ({
              ...m,
              events: [...(m.events ?? []), traceEv],
            }));
          } else if (event === "cart_updated") {
            onCartUpdated((payload.cart as CartView | null) ?? null);
          } else if (event === "order_placed" && payload.order) {
            onOrderPlaced(payload.order as OrderView, true);
          } else if (event === "done") {
            const finalReply = String(payload.reply ?? "");
            patchAssistant((m) => ({
              ...m,
              content: m.content || finalReply,
              latency_ms:
                typeof payload.latency_ms === "number"
                  ? payload.latency_ms
                  : undefined,
              tool_calls:
                typeof payload.tool_calls === "number"
                  ? payload.tool_calls
                  : undefined,
              isStreaming: false,
            }));
            if (finalReply) {
              voiceOut.speak(finalReply);
            }
          } else if (event === "error") {
            patchAssistant((m) => ({
              ...m,
              error: String(payload.message ?? "Agent encountered an error."),
              isStreaming: false,
            }));
          }
        },
      });
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        patchAssistant((m) => ({
          ...m,
          error: (err as Error).message || "Could not connect to Genie agent.",
          isStreaming: false,
        }));
      }
    } finally {
      patchAssistant((m) => ({ ...m, isStreaming: false }));
      setIsStreaming(false);
      abortRef.current = null;
      // Persist the completed turn atomically in Neon PostgreSQL.
      if (finalAssistant.content || finalAssistant.error) {
        void saveConversationMessages(activeSessionId, [
          userMsg,
          { ...finalAssistant, isStreaming: false },
        ])
          .then((summary) => {
            setConversations((prev) => [
              summary,
              ...prev.filter((c) => c.id !== summary.id),
            ]);
          })
          .catch(() => {
            // Keep turn visible in UI even if background save fails
          });
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  return (
    <div className="flex h-[calc(100vh-140px)] min-h-[520px] flex-col rounded-2xl border border-stone-200/80 bg-white shadow-sm">
      {/* Chat header */}
      <div className="flex items-center justify-between border-b border-stone-100 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-100 text-orange-600">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-stone-900">
              Genie Chat
              <AgentBadge status={agentStatus} />
            </div>
            <div className="text-[11px] text-stone-500">
              Streaming replies with live MCP tool traces & guardrail checks
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {voiceOut.supported && (
            <button
              type="button"
              onClick={voiceOut.toggle}
              title={
                voiceOut.enabled
                  ? "Voice replies ON (click to mute)"
                  : "Enable voice replies (reads Genie aloud)"
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                voiceOut.enabled
                  ? "border-orange-300 bg-orange-50 text-orange-700"
                  : "border-stone-200 text-stone-500 hover:bg-stone-50"
              }`}
            >
              {voiceOut.enabled ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {voiceOut.enabled ? "Voice On" : "Voice"}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              historyOpen
                ? "border-orange-300 bg-orange-50 text-orange-700"
                : "border-stone-200 text-stone-600 hover:bg-stone-50"
            }`}
          >
            <History className="h-3.5 w-3.5" />
            History
            {conversations.length > 0 && (
              <span className="rounded-full bg-stone-200/80 px-1.5 py-0.2 text-[10px] font-bold text-stone-700">
                {conversations.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={handleNewChat}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            New chat
          </button>
        </div>
      </div>

      {/* Saved conversations drawer */}
      {historyOpen && (
        <div className="max-h-64 overflow-y-auto border-b border-stone-200 bg-stone-50/90 px-4 py-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Saved conversations ({conversations.length})
            </span>
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="rounded p-0.5 text-stone-400 hover:text-stone-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {historyLoading ? (
            <p className="py-3 text-center text-xs text-stone-400">
              Loading saved chats from database…
            </p>
          ) : conversations.length === 0 ? (
            <p className="py-3 text-center text-xs text-stone-400">
              No saved chats yet. Your conversations save automatically to Postgres.
            </p>
          ) : (
            <div className="space-y-1.5">
              {conversations.map((conv) => {
                const active = conv.id === sessionId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => void handleSelectConversation(conv)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                      active
                        ? "border-orange-300 bg-white shadow-sm"
                        : "border-stone-200/80 bg-white/70 hover:bg-white"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-orange-500" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-stone-800">
                          {conv.title}
                        </div>
                        <div className="text-[10px] text-stone-400">
                          {conv.message_count} msg(s) ·{" "}
                          {new Date(conv.updated_at).toLocaleString()}
                        </div>
                      </div>
                    </div>
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => void handleDeleteConversation(e, conv.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          void handleDeleteConversation(
                            e as unknown as React.MouseEvent,
                            conv.id
                          );
                        }
                      }}
                      className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                      title="Delete conversation"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* On-demand real-time food suggestion bar (no stale clock!) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 bg-gradient-to-r from-orange-50/60 to-amber-50/40 px-4 py-1.5 text-[11px] text-stone-600">
        <span className="inline-flex items-center gap-1.5 text-stone-600">
          <Sparkles className="h-3.5 w-3.5 text-orange-500" />
          Not sure what to order right now?
        </span>
        <button
          type="button"
          disabled={isStreaming || suggestingNow}
          onClick={() => void handleSuggestForNow()}
          className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-orange-700 transition hover:bg-orange-50 disabled:opacity-50"
        >
          {suggestingNow ? "Checking live weather…" : "Suggest for right now →"}
        </button>
      </div>

      {/* Warning banner if agent missing Gemini key */}
      {agentStatus === "no_key" && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            <code>GEMINI_API_KEY</code> is not set on the agent service yet. Add
            it in <code>apps/agent/.env</code> and restart — you can still use
            Browse, Cart, and Live Order Tracking right now!
          </span>
        </div>
      )}

      {/* Messages area */}
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-lg shadow-orange-500/20">
              <Sparkles className="h-6 w-6" />
            </div>
            <h3 className="text-base font-bold text-stone-900">
              What are you craving, {user.name.split(" ")[0]}?
            </h3>
            <p className="mt-1 max-w-md text-xs text-stone-500">
              I only recommend dishes safe for your <strong>{user.diet}</strong>{" "}
              profile
              {user.allergens.length > 0 && (
                <>
                  {" "}
                  and block{" "}
                  <strong>{user.allergens.join(", ")}</strong>
                </>
              )}
              . I always show a preview before placing an order.
            </p>
            <div className="mt-5 flex max-w-xl flex-wrap justify-center gap-2">
              {starterPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void sendMessage(p)}
                  className="rounded-full border border-orange-200 bg-orange-50/70 px-3.5 py-1.5 text-xs font-medium text-orange-800 transition hover:bg-orange-100"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === "user" ? "items-end" : "items-start"
              }`}
            >
              {msg.role === "user" ? (
                <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-orange-500 px-4 py-2.5 text-sm text-white shadow-sm">
                  {msg.content}
                </div>
              ) : (
                <div className="w-full max-w-[92%] space-y-2">
                  {msg.events && msg.events.length > 0 && (
                    <ToolTraceList events={msg.events} />
                  )}

                  <div className="rounded-2xl rounded-bl-sm border border-stone-200/80 bg-[#FFFAF5] px-4 py-3">
                    {msg.content ? (
                      <RichText text={msg.content} />
                    ) : msg.isStreaming ? (
                      <div className="flex items-center gap-1.5 py-1">
                        <span className="typing-dot h-2 w-2 rounded-full bg-orange-400" />
                        <span className="typing-dot h-2 w-2 rounded-full bg-orange-400" />
                        <span className="typing-dot h-2 w-2 rounded-full bg-orange-400" />
                      </div>
                    ) : null}

                    {msg.error && (
                      <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>{formatFriendlyChatError(msg.error)}</span>
                      </div>
                    )}
                  </div>

                  {!msg.isStreaming && (msg.latency_ms || msg.tool_calls) ? (
                    <div className="flex items-center gap-3 px-1 text-[11px] text-stone-400">
                      {typeof msg.tool_calls === "number" && (
                        <span>{msg.tool_calls} tool call(s)</span>
                      )}
                      {typeof msg.latency_ms === "number" && (
                        <span>{(msg.latency_ms / 1000).toFixed(2)}s</span>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Pinned live SSE order tracking pushed directly into the chat thread (G3) */}
      {activeOrder &&
        activeOrder.status !== "DELIVERED" &&
        activeOrder.status !== "CANCELLED" && (
          <LiveOrderCard
            order={activeOrder}
            onOrderUpdated={onOrderUpdated}
            onOpenOrdersTab={onOpenOrdersTab}
          />
        )}

      {/* Input box */}
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-1 border-t border-stone-100 p-3"
      >
        {(voiceIn.listening || voiceIn.error) && (
          <div
            className={`px-1 text-[11px] font-medium ${
              voiceIn.error ? "text-rose-600" : "text-orange-600"
            }`}
          >
            {voiceIn.error
              ? voiceIn.error
              : "Listening (en-IN / Hinglish)… tap mic again to stop."}
          </div>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={voiceIn.toggle}
            disabled={isStreaming}
            title={
              voiceIn.supported
                ? voiceIn.listening
                  ? "Stop voice input"
                  : "Speak your order (English / Hinglish)"
                : "Voice input not supported in this browser"
            }
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition disabled:opacity-40 ${
              voiceIn.listening
                ? "animate-pulse border-rose-400 bg-rose-500 text-white shadow-sm"
                : "border-stone-200 bg-stone-50 text-stone-600 hover:border-orange-300 hover:text-orange-600"
            }`}
          >
            {voiceIn.listening ? (
              <MicOff className="h-4 w-4" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isStreaming}
            placeholder='Try English, Hinglish ("kuch spicy 300 ke andar"), or tap the mic'
            className="flex-1 rounded-xl border border-stone-200 bg-stone-50 px-4 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={isStreaming || !input.trim()}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-500 text-white shadow-sm transition hover:bg-orange-600 disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}

function AgentBadge({
  status,
}: {
  status: "checking" | "ready" | "no_key" | "offline";
}) {
  if (status === "ready") {
    return (
      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
        Online
      </span>
    );
  }
  if (status === "checking") {
    return (
      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-500">
        Waking up…
      </span>
    );
  }
  if (status === "no_key") {
    return (
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
        Key needed
      </span>
    );
  }
  return (
    <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
      Offline
    </span>
  );
}

function ToolTraceList({ events }: { events: ToolTraceEvent[] }) {
  // Collapsed by default so the chat stays clean; click to expand details.
  const [expanded, setExpanded] = useState(false);
  const guardrails = events.filter((e) => e.kind === "guardrail");
  const results = events.filter((e) => e.kind === "tool_result");

  return (
    <div className="overflow-hidden rounded-xl border border-stone-200 bg-stone-50/80 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-1.5 text-left font-medium text-stone-600 hover:bg-stone-100"
      >
        <span className="flex items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <Wrench className="h-3.5 w-3.5 text-orange-500" />
          Tool trace ({results.length} completed)
          {guardrails.length > 0 && (
            <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              <ShieldAlert className="h-3 w-3" />
              {guardrails.length} guardrail
            </span>
          )}
        </span>
      </button>

      {expanded && (
        <div className="space-y-1 border-t border-stone-200/70 px-3 py-2">
          {events.map((ev) => {
            if (ev.kind === "guardrail") {
              return (
                <div
                  key={ev.id}
                  className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900"
                >
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <div>
                    <span className="font-bold">{ev.code}</span>
                    {ev.message && <span className="ml-1.5">{ev.message}</span>}
                  </div>
                </div>
              );
            }
            if (ev.kind === "tool_call") {
              return (
                <div
                  key={ev.id}
                  className="flex items-center gap-2 font-mono text-[11px] text-stone-500"
                >
                  <span className="text-orange-600">→ {ev.tool}</span>
                  {ev.args && Object.keys(ev.args).length > 0 && (
                    <span className="truncate text-stone-400">
                      {JSON.stringify(ev.args)}
                    </span>
                  )}
                </div>
              );
            }
            return (
              <div
                key={ev.id}
                className="flex items-center justify-between gap-2 pl-3 text-[11px]"
              >
                <span className="flex items-center gap-1.5 text-stone-700">
                  {ev.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                  )}
                  {ev.summary}
                </span>
                {typeof ev.latency_ms === "number" && (
                  <span className="shrink-0 font-mono text-[10px] text-stone-400">
                    {ev.latency_ms}ms
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
