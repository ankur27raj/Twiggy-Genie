import axios, { AxiosError } from "axios";
import type {
  CartView,
  ChatMessage,
  Diet,
  Dish,
  OrderPreview,
  OrderView,
  RestaurantSummary,
  ToolTraceEvent,
  UserProfile,
} from "../types";

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL ?? "http://localhost:4000"
).replace(/\/$/, "");

export const AGENT_BASE_URL = (
  import.meta.env.VITE_AGENT_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

const TOKEN_STORAGE_KEY = "twiggy_genie_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

let onUnauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorizedHandler = fn;
}

/**
 * Shared Axios instance for all standard JSON REST calls.
 * Streaming SSE endpoints use native fetch() in src/lib/sse.ts.
 */
export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 25_000,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    const status = error.response?.status;
    const reqUrl = error.config?.url ?? "";
    // Do not force-logout on login/signup failures.
    if (
      status === 401 &&
      !reqUrl.includes("/api/auth/login") &&
      !reqUrl.includes("/api/auth/signup")
    ) {
      onUnauthorizedHandler?.();
    }
    return Promise.reject(error);
  }
);

export function extractApiError(err: unknown): {
  message: string;
  code?: string;
} {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as
      | { error?: { message?: string; code?: string }; detail?: string }
      | undefined;
    if (data?.error?.message) {
      return { message: data.error.message, code: data.error.code };
    }
    if (data?.detail) {
      return { message: data.detail };
    }
    if (err.message) {
      return { message: err.message };
    }
  }
  if (err instanceof Error) {
    return { message: err.message };
  }
  return { message: "Something went wrong. Please try again." };
}

// Health pings (used to gently warm sleeping free-tier services on Render / Cloud Run)
export async function pingApiHealth(): Promise<boolean> {
  try {
    await api.get("/health", { timeout: 60_000 });
    return true;
  } catch {
    return false;
  }
}

export async function pingAgentHealth(): Promise<{
  ok: boolean;
  api_key_configured?: boolean;
}> {
  try {
    const res = await axios.get(`${AGENT_BASE_URL}/health`, { timeout: 60_000 });
    return {
      ok: Boolean(res.data?.ok),
      api_key_configured: Boolean(res.data?.api_key_configured),
    };
  } catch {
    return { ok: false };
  }
}

// Auth & Profile
export async function signup(payload: {
  email: string;
  password: string;
  name: string;
  city: string;
  address?: string;
  diet: Diet;
  allergens: string[];
  default_budget: number;
}): Promise<{ token: string; user: UserProfile }> {
  const { data } = await api.post("/api/auth/signup", payload);
  return data;
}

export async function login(
  email: string,
  password: string
): Promise<{ token: string; user: UserProfile }> {
  const { data } = await api.post("/api/auth/login", { email, password });
  return data;
}

export async function logout(): Promise<void> {
  try {
    await api.post("/api/auth/logout");
  } catch {
    // Ignore errors when clearing local session
  }
}

export async function getMe(): Promise<UserProfile> {
  const { data } = await api.get("/api/me");
  return data.user;
}

export async function updateMe(
  patch: Partial<{
    name: string;
    city: string;
    address: string;
    diet: Diet;
    allergens: string[];
    default_budget: number;
  }>
): Promise<UserProfile> {
  const { data } = await api.patch("/api/me", patch);
  return data.user;
}

// Catalog
export async function searchRestaurants(params: {
  query?: string;
  city?: string;
  cuisine?: string;
  max_price?: number;
  max_eta_minutes?: number;
  min_spice_level?: number;
  include_closed?: boolean;
  limit?: number;
}): Promise<{
  total_matches: number;
  restaurants: RestaurantSummary[];
}> {
  const { data } = await api.get("/api/restaurants", { params });
  return data;
}

export async function getRestaurantMenu(
  restaurantId: string,
  params?: { query?: string; only_safe_for_user?: boolean }
): Promise<{
  restaurant: RestaurantSummary;
  dish_count: number;
  dishes: Dish[];
}> {
  const { data } = await api.get(`/api/restaurants/${restaurantId}/menu`, {
    params,
  });
  return data;
}

// Cart
export async function fetchCart(): Promise<CartView> {
  const { data } = await api.get("/api/cart");
  return data;
}

export async function addCartItem(
  dish_id: string,
  quantity = 1
): Promise<CartView> {
  const { data } = await api.post("/api/cart/items", { dish_id, quantity });
  return data;
}

export async function updateCartItem(
  dishId: string,
  quantity: number
): Promise<CartView> {
  const { data } = await api.patch(`/api/cart/items/${dishId}`, { quantity });
  return data;
}

export async function removeCartItem(dishId: string): Promise<CartView> {
  const { data } = await api.delete(`/api/cart/items/${dishId}`);
  return data;
}

export async function clearCart(): Promise<CartView> {
  const { data } = await api.delete("/api/cart");
  return data;
}

// Orders
export async function previewOrder(): Promise<OrderPreview> {
  const { data } = await api.post("/api/orders/preview");
  return data;
}

export async function placeOrder(
  confirmation_id: string,
  confirm_high_value = false
): Promise<OrderView> {
  const { data } = await api.post("/api/orders", {
    confirmation_id,
    confirm_high_value,
  });
  return data;
}

export async function fetchOrders(): Promise<OrderView[]> {
  const { data } = await api.get("/api/orders");
  return data.orders;
}

export async function cancelOrder(
  orderId: string,
  reason = "Cancelled by user"
): Promise<OrderView> {
  const { data } = await api.post(`/api/orders/${orderId}/cancel`, { reason });
  return data;
}

export async function deleteAgentSession(sessionId: string): Promise<void> {
  const token = getStoredToken();
  if (!token) return;
  try {
    await axios.delete(`${AGENT_BASE_URL}/sessions/${sessionId}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 10_000,
    });
  } catch {
    // Best effort
  }
}

// Persistent Conversations (Neon PostgreSQL)
export interface ConversationSummary {
  id: string;
  title: string;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export async function listConversations(): Promise<ConversationSummary[]> {
  const { data } = await api.get("/api/conversations");
  return data.conversations;
}

export async function getConversation(id: string): Promise<{
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: ChatMessage[];
}> {
  const { data } = await api.get(`/api/conversations/${id}`);
  return {
    ...data,
    messages: (data.messages ?? []).map(
      (m: {
        id: string;
        role: "user" | "assistant";
        content: string;
        tool_events?: ToolTraceEvent[];
        latency_ms?: number | null;
        tool_calls?: number | null;
        error?: string | null;
      }) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        events: Array.isArray(m.tool_events) ? m.tool_events : [],
        latency_ms: m.latency_ms ?? undefined,
        tool_calls: m.tool_calls ?? undefined,
        error: m.error ?? undefined,
        isStreaming: false,
      })
    ),
  };
}

export async function saveConversationMessages(
  conversationId: string,
  messages: ChatMessage[],
  title?: string
): Promise<ConversationSummary> {
  const { data } = await api.post(`/api/conversations/${conversationId}/messages`, {
    title,
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      tool_events: m.events ?? [],
      latency_ms: m.latency_ms ?? null,
      tool_calls: m.tool_calls ?? null,
      error: m.error ?? null,
    })),
  });
  return data.conversation;
}

export async function deleteConversation(conversationId: string): Promise<void> {
  await api.delete(`/api/conversations/${conversationId}`);
}

// Live time-of-day + weather context (Open-Meteo backed, cached 15 min per city)
export interface ContextInfo {
  city: string;
  local_time: string;
  time_of_day: string;
  weather_available: boolean;
  temperature_c: number | null;
  weather_condition: string | null;
  is_rainy: boolean;
  suggestion_hint: string;
  starter_prompts: string[];
}

export async function fetchContext(): Promise<ContextInfo> {
  const { data } = await api.get("/api/context");
  return data;
}
