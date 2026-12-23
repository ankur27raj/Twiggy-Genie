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

// Group Orders (shared link bonus feature)
export interface GroupParticipantView {
  participant_id: string;
  display_name: string;
  diet: Diet;
  allergens: string[];
  is_host: boolean;
  subtotal: number;
  estimated_total_share: number;
  item_count: number;
}

export interface GroupItemView {
  item_id: string;
  participant_id: string;
  participant_name: string;
  participant_is_host: boolean;
  dish_id: string;
  dish_name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  host_safety_warning: string | null;
}

export interface GroupOrderView {
  id: string;
  title: string;
  status: "OPEN" | "LOCKED" | "ORDERED" | "CANCELLED";
  is_expired?: boolean;
  order_id: string | null;
  host_name: string;
  delivery_address: string | null;
  expires_at: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    rating: number;
    is_open: boolean;
    eta_minutes: number;
  };
  participants: GroupParticipantView[];
  items: GroupItemView[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  exceeds_high_value_threshold: boolean;
  me: {
    participant_id: string;
    display_name: string;
    diet: Diet;
    allergens: string[];
    is_host: boolean;
  } | null;
}

export interface GroupMenuDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  safe_for_me: boolean;
  safety_reasons: string[];
}

export interface GroupCheckoutPreview {
  confirmation_id: string;
  expires_at: string;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  requires_high_value_confirm: boolean;
  high_value_threshold_inr: number;
  group_warnings: string[];
}

export function getStoredGroupToken(groupId: string): string | null {
  return sessionStorage.getItem(`twiggy_grp_tok_${groupId}`);
}

export function setStoredGroupToken(groupId: string, token: string | null): void {
  if (token) {
    sessionStorage.setItem(`twiggy_grp_tok_${groupId}`, token);
  } else {
    sessionStorage.removeItem(`twiggy_grp_tok_${groupId}`);
  }
}

export interface GroupOrderSummary {
  id: string;
  title: string;
  status: "OPEN" | "LOCKED" | "ORDERED" | "CANCELLED";
  is_expired: boolean;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_city: string;
  order_id: string | null;
  expires_at: string;
  created_at: string;
  participant_count: number;
  item_count: number;
  total: number;
  share_path: string;
}

export async function listGroupOrders(): Promise<GroupOrderSummary[]> {
  const { data } = await api.get("/api/groups");
  return data.groups;
}

export async function createGroupOrder(
  restaurant_id: string,
  title?: string,
  expires_in_minutes = 120
): Promise<{ group: GroupOrderView; share_path: string }> {
  const { data } = await api.post("/api/groups", {
    restaurant_id,
    title,
    expires_in_minutes,
  });
  return data;
}

export async function cancelGroupOrder(groupId: string): Promise<GroupOrderView> {
  const { data } = await api.post(`/api/groups/${groupId}/cancel`);
  return data.group;
}

export async function fetchGroupOrder(
  groupId: string,
  guestToken?: string | null
): Promise<GroupOrderView> {
  const { data } = await api.get(`/api/groups/${groupId}`, {
    headers: guestToken ? { "X-Group-Token": guestToken } : undefined,
  });
  return data.group;
}

export async function fetchGroupMenu(
  groupId: string,
  guestToken?: string | null
): Promise<{
  restaurant_id: string;
  restaurant_is_open: boolean;
  dishes: GroupMenuDish[];
}> {
  const { data } = await api.get(`/api/groups/${groupId}/menu`, {
    headers: guestToken ? { "X-Group-Token": guestToken } : undefined,
  });
  return data;
}

export async function joinGroupOrder(
  groupId: string,
  payload: { display_name: string; diet: Diet; allergens: string[] }
): Promise<{ guest_token: string; group: GroupOrderView }> {
  const { data } = await api.post(`/api/groups/${groupId}/join`, payload);
  return data;
}

export async function addGroupItem(
  groupId: string,
  dish_id: string,
  quantity: number,
  guestToken?: string | null
): Promise<GroupOrderView> {
  const { data } = await api.post(
    `/api/groups/${groupId}/items`,
    { dish_id, quantity },
    { headers: guestToken ? { "X-Group-Token": guestToken } : undefined }
  );
  return data.group;
}

export async function updateGroupItem(
  groupId: string,
  itemId: string,
  quantity: number,
  guestToken?: string | null
): Promise<GroupOrderView> {
  const { data } = await api.patch(
    `/api/groups/${groupId}/items/${itemId}`,
    { quantity },
    { headers: guestToken ? { "X-Group-Token": guestToken } : undefined }
  );
  return data.group;
}

export async function removeGroupItem(
  groupId: string,
  itemId: string,
  guestToken?: string | null
): Promise<GroupOrderView> {
  const { data } = await api.delete(`/api/groups/${groupId}/items/${itemId}`, {
    headers: guestToken ? { "X-Group-Token": guestToken } : undefined,
  });
  return data.group;
}

export async function setGroupLock(
  groupId: string,
  locked: boolean
): Promise<GroupOrderView> {
  const { data } = await api.post(`/api/groups/${groupId}/lock`, { locked });
  return data.group;
}

export async function previewGroupCheckout(
  groupId: string
): Promise<GroupCheckoutPreview> {
  const { data } = await api.post(`/api/groups/${groupId}/checkout`);
  return data;
}

export async function placeGroupOrder(
  groupId: string,
  confirmation_id: string,
  confirm_high_value = false
): Promise<{ order_id: string; total: number; status: string }> {
  const { data } = await api.post(`/api/groups/${groupId}/place`, {
    confirmation_id,
    confirm_high_value,
  });
  return data.order;
}
