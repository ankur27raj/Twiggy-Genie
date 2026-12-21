import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import type {
  CartView,
  ChatMessage,
  OrderView,
  ToolTraceEvent,
  UserProfile,
} from "../types";
import { AGENT_BASE_URL, deleteAgentSession, getStoredToken } from "../lib/api";
import { streamSse } from "../lib/sse";
import { RichText } from "./RichText";

interface ChatPanelProps {
  user: UserProfile;
  agentStatus: "checking" | "ready" | "no_key" | "offline";
  onCartUpdated: (cart: CartView | null) => void;
  onOrderPlaced: (order: OrderView) => void;
}

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function ChatPanel({
  user,
  agentStatus,
  onCartUpdated,
  onOrderPlaced,
}: ChatPanelProps) {
  const [sessionId, setSessionId] = useState(() => makeId("sess"));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const starterPrompts = [
    `Order something spicy under ₹300 that arrives in 30 minutes`,
    `Show top rated ${user.diet} places in ${user.city}`,
    `Show my cart`,
    `Something nice`,
  ];

  const handleReset = async () => {
    abortRef.current?.abort();
    await deleteAgentSession(sessionId);
    setSessionId(makeId("sess"));
    setMessages([]);
    setIsStreaming(false);
  };

  const sendMessage = async (textRaw: string) => {
    const text = textRaw.trim();
    if (!text || isStreaming) return;
    const token = getStoredToken();
    if (!token) return;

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

    const patchAssistant = (updater: (m: ChatMessage) => ChatMessage) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? updater(m) : m))
      );
    };

    try {
      await streamSse(`${AGENT_BASE_URL}/chat/stream`, {
        method: "POST",
        token,
        body: { message: text, session_id: sessionId },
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
            onOrderPlaced(payload.order as OrderView);
          } else if (event === "done") {
            patchAssistant((m) => ({
              ...m,
              content: m.content || String(payload.reply ?? ""),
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
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          New chat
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
                      <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                        {msg.error}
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

      {/* Input box */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-stone-100 p-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={isStreaming}
          placeholder='Try: "make it two", "swap paneer for something milder", or "yes place the order"'
          className="flex-1 rounded-xl border border-stone-200 bg-stone-50 px-4 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={isStreaming || !input.trim()}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-500 text-white shadow-sm transition hover:bg-orange-600 disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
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
  const [expanded, setExpanded] = useState(true);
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
