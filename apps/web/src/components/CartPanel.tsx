import { useState } from "react";
import {
  AlertTriangle,
  Clock,
  MapPin,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import type { CartView, OrderPreview, OrderView } from "../types";
import {
  clearCart,
  extractApiError,
  placeOrder,
  previewOrder,
  removeCartItem,
  updateCartItem,
} from "../lib/api";

interface CartPanelProps {
  cart: CartView | null;
  onCartChange: (cart: CartView) => void;
  onOrderPlaced: (order: OrderView) => void;
}

export function CartPanel({
  cart,
  onCartChange,
  onOrderPlaced,
}: CartPanelProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [confirmHighValue, setConfirmHighValue] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runMutation = async (key: string, fn: () => Promise<CartView>) => {
    setBusyId(key);
    setError(null);
    setPreview(null);
    setConfirmHighValue(false);
    try {
      const updated = await fn();
      onCartChange(updated);
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  const handlePreview = async () => {
    setBusyId("preview");
    setError(null);
    setConfirmHighValue(false);
    try {
      const p = await previewOrder();
      setPreview(p);
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  const handlePlace = async () => {
    if (!preview) return;
    setBusyId("place");
    setError(null);
    try {
      const order = await placeOrder(
        preview.confirmation_id,
        preview.requires_high_value_confirm ? confirmHighValue : false
      );
      setPreview(null);
      setConfirmHighValue(false);
      onOrderPlaced(order);
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  const items = cart?.items ?? [];

  return (
    <div className="flex flex-col rounded-2xl border border-stone-200/80 bg-white shadow-sm lg:sticky lg:top-20 lg:max-h-[calc(100vh-140px)]">
      <div className="flex items-center justify-between border-b border-stone-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-orange-500" />
          <h2 className="text-sm font-bold text-stone-900">
            Live Cart ({cart?.item_count ?? 0})
          </h2>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            disabled={busyId === "clear"}
            onClick={() => void runMutation("clear", clearCart)}
            className="text-xs font-medium text-stone-400 hover:text-rose-600"
          >
            Clear
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <ShoppingBag className="mx-auto mb-2 h-8 w-8 text-stone-300" />
          <p className="text-sm font-medium text-stone-500">Your cart is empty</p>
          <p className="mt-1 text-xs text-stone-400">
            Ask Genie or browse restaurants to add safe dishes.
          </p>
        </div>
      ) : (
        <>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {items.map((item) => (
              <div
                key={item.dish_id}
                className="rounded-xl border border-stone-100 bg-stone-50/70 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <DietDot vegType={item.veg_type} jain={item.jain_friendly} />
                      <span className="text-xs font-semibold text-stone-900">
                        {item.dish_name}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-stone-500">
                      {item.restaurant_name} · ₹{item.unit_price} each
                    </div>
                    {!item.safe_for_user && (
                      <div className="mt-1 text-[11px] font-medium text-rose-600">
                        {item.safety_reasons.join("; ")}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busyId === item.dish_id}
                    onClick={() =>
                      void runMutation(item.dish_id, () =>
                        removeCartItem(item.dish_id)
                      )
                    }
                    className="text-stone-400 hover:text-rose-500"
                    title="Remove"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-2.5 flex items-center justify-between">
                  <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white">
                    <button
                      type="button"
                      disabled={busyId === item.dish_id}
                      onClick={() =>
                        void runMutation(item.dish_id, () =>
                          updateCartItem(item.dish_id, item.quantity - 1)
                        )
                      }
                      className="p-1.5 text-stone-600 hover:text-orange-600"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="min-w-[20px] text-center text-xs font-bold">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={busyId === item.dish_id}
                      onClick={() =>
                        void runMutation(item.dish_id, () =>
                          updateCartItem(item.dish_id, item.quantity + 1)
                        )
                      }
                      className="p-1.5 text-stone-600 hover:text-orange-600"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  <span className="text-xs font-bold text-stone-900">
                    ₹{item.line_total}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-3 border-t border-stone-100 p-4">
            {/* Address & ETA */}
            <div className="space-y-1 text-[11px] text-stone-500">
              <div className="flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                <span className="truncate">{cart?.delivery_address}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                <span>Est. delivery: ~{cart?.eta_minutes} mins</span>
              </div>
            </div>

            {/* Pricing */}
            <div className="space-y-1 border-t border-dashed border-stone-200 pt-2.5 text-xs">
              <div className="flex justify-between text-stone-600">
                <span>Subtotal</span>
                <span>₹{cart?.subtotal}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Delivery fee</span>
                <span>
                  {cart?.delivery_fee === 0 ? "FREE" : `₹${cart?.delivery_fee}`}
                </span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>GST (5%)</span>
                <span>₹{cart?.taxes}</span>
              </div>
              <div className="flex justify-between pt-1 text-sm font-bold text-stone-900">
                <span>Total</span>
                <span>₹{cart?.total}</span>
              </div>
            </div>

            {/* Warnings */}
            {cart && !cart.within_default_budget && (
              <div className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Above your default budget of ₹{cart.default_budget}.
                </span>
              </div>
            )}

            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700">
                {error}
              </div>
            )}

            {!preview ? (
              <button
                type="button"
                disabled={busyId === "preview"}
                onClick={() => void handlePreview()}
                className="w-full rounded-xl bg-stone-900 py-2.5 text-xs font-bold text-white transition hover:bg-stone-800 disabled:opacity-60"
              >
                {busyId === "preview"
                  ? "Validating cart..."
                  : "Preview order & get confirmation ID"}
              </button>
            ) : (
              <div className="space-y-2.5 rounded-xl border border-orange-200 bg-orange-50/70 p-3">
                <div className="text-[11px] text-stone-700">
                  <div className="font-bold text-orange-800">
                    Confirmation ready
                  </div>
                  <code className="mt-0.5 block font-mono text-[10px] text-stone-600">
                    {preview.confirmation_id}
                  </code>
                </div>

                {preview.requires_high_value_confirm && (
                  <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900">
                    <input
                      type="checkbox"
                      checked={confirmHighValue}
                      onChange={(e) => setConfirmHighValue(e.target.checked)}
                      className="mt-0.5 accent-orange-600"
                    />
                    <span>
                      I confirm placing this high-value order of{" "}
                      <strong>₹{preview.total}</strong> (above ₹
                      {preview.high_value_threshold_inr}).
                    </span>
                  </label>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(null);
                      setConfirmHighValue(false);
                    }}
                    className="flex-1 rounded-lg border border-stone-200 bg-white py-2 text-xs font-semibold text-stone-600"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={
                      busyId === "place" ||
                      (preview.requires_high_value_confirm && !confirmHighValue)
                    }
                    onClick={() => void handlePlace()}
                    className="flex-1 rounded-lg bg-orange-500 py-2 text-xs font-bold text-white hover:bg-orange-600 disabled:opacity-45"
                  >
                    {busyId === "place" ? "Placing..." : `Place ₹${preview.total}`}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function DietDot({ vegType, jain }: { vegType: string; jain?: boolean }) {
  const color = jain
    ? "border-teal-600 bg-teal-600"
    : vegType === "veg"
      ? "border-emerald-600 bg-emerald-600"
      : vegType === "egg"
        ? "border-amber-500 bg-amber-500"
        : "border-rose-600 bg-rose-600";
  const border = color.split(" ")[0];
  const bg = color.split(" ")[1];
  return (
    <span
      className={`inline-flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border ${border}`}
      title={jain ? "Jain-friendly" : vegType}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${bg}`} />
    </span>
  );
}
