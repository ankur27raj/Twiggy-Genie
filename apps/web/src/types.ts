export type Diet = "jain" | "veg" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export const COMMON_ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
  "fish",
] as const;

export const CUISINES = [
  "South Indian",
  "North Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Desserts",
  "Seafood",
] as const;

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  is_eval?: boolean;
  created_at?: string;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  untrusted_merchant_text: boolean;
  merchant_notice?: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  min_eta_minutes: number;
  matching_dish_count: number;
  min_dish_price: number | null;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  safe_for_user: boolean;
  safety_reasons: string[];
}

export interface CartItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_is_open: boolean;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  eta_minutes: number;
  safe_for_user: boolean;
  safety_reasons: string[];
}

export interface CartView {
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  default_budget: number;
  within_default_budget: boolean;
  exceeds_high_value_threshold: boolean;
  has_closed_restaurant: boolean;
  has_safety_violation: boolean;
  cart_hash: string;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  delivery_address: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  within_default_budget: boolean;
  requires_high_value_confirm: boolean;
  high_value_threshold_inr: number;
  warnings: string[];
}

export interface OrderHistoryEntry {
  status: OrderStatus;
  at: string;
  note: string;
}

export interface OrderItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  unit_price: number;
  quantity: number;
}

export interface OrderView {
  order_id: string;
  status: OrderStatus;
  can_cancel: boolean;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  eta_remaining_minutes: number;
  cancel_reason: string | null;
  status_history: OrderHistoryEntry[];
  items: OrderItem[];
  placed_at: string;
  updated_at: string;
  cancelled_at: string | null;
}

export interface ToolTraceEvent {
  id: string;
  kind: "tool_call" | "tool_result" | "guardrail";
  tool?: string;
  args?: Record<string, unknown>;
  ok?: boolean;
  summary?: string;
  latency_ms?: number | null;
  sanitized?: boolean;
  code?: string;
  message?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  events?: ToolTraceEvent[];
  latency_ms?: number;
  tool_calls?: number;
  isStreaming?: boolean;
  error?: string;
}
