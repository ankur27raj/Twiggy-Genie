import { useEffect, useState } from "react";
import { CheckCircle2, Clock, MapPin, Package, XCircle } from "lucide-react";
import type { OrderStatus, OrderView } from "../types";
import {
  API_BASE_URL,
  cancelOrder,
  extractApiError,
  getStoredToken,
} from "../lib/api";
import { streamSse } from "../lib/sse";

const LIFECYCLE_STEPS: { status: OrderStatus; label: string }[] = [
  { status: "PLACED", label: "Placed" },
  { status: "ACCEPTED", label: "Accepted" },
  { status: "PREPARING", label: "Preparing" },
  { status: "OUT_FOR_DELIVERY", label: "On the way" },
  { status: "DELIVERED", label: "Delivered" },
];

interface OrdersPanelProps {
  orders: OrderView[];
  activeOrderId: string | null;
  onOrderUpdated: (order: OrderView) => void;
  onRefresh: () => void;
}

export function OrdersPanel({
  orders,
  activeOrderId,
  onOrderUpdated,
  onRefresh,
}: OrdersPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(
    activeOrderId ?? orders[0]?.order_id ?? null
  );
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (activeOrderId) {
      setSelectedId(activeOrderId);
    } else if (!selectedId && orders[0]) {
      setSelectedId(orders[0].order_id);
    }
  }, [activeOrderId, orders, selectedId]);

  const activeOrder = orders.find((o) => o.order_id === selectedId) ?? orders[0];

  // Live SSE order tracking stream (G3)
  useEffect(() => {
    if (
      !activeOrder ||
      activeOrder.status === "DELIVERED" ||
      activeOrder.status === "CANCELLED"
    ) {
      return;
    }
    const token = getStoredToken();
    if (!token) return;

    const controller = new AbortController();
    void streamSse(`${API_BASE_URL}/api/orders/${activeOrder.order_id}/stream`, {
      token,
      signal: controller.signal,
      onEvent: ({ event, data }) => {
        if ((event === "status" || event === "done") && data) {
          onOrderUpdated(data as OrderView);
        }
      },
    }).catch(() => {
      // Ignore abort errors on unmount / switch
    });

    return () => controller.abort();
  }, [activeOrder?.order_id, activeOrder?.status, onOrderUpdated]);

  const handleCancel = async (orderId: string) => {
    setCancelling(true);
    setError(null);
    try {
      const updated = await cancelOrder(orderId, "Cancelled from Genie web app");
      onOrderUpdated(updated);
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setCancelling(false);
    }
  };

  if (orders.length === 0) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white py-16 text-center shadow-sm">
        <Package className="mx-auto mb-2 h-10 w-10 text-stone-300" />
        <p className="text-sm font-semibold text-stone-700">No orders yet</p>
        <p className="mt-1 text-xs text-stone-400">
          Place an order via Genie Chat or Browse to watch live status updates.
        </p>
      </div>
    );
  }

  const currentIdx = activeOrder
    ? LIFECYCLE_STEPS.findIndex((s) => s.status === activeOrder.status)
    : -1;

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Order list */}
      <div className="space-y-2 lg:col-span-5">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500">
            Your orders ({orders.length})
          </h3>
          <button
            type="button"
            onClick={onRefresh}
            className="text-xs font-medium text-orange-600 hover:underline"
          >
            Refresh
          </button>
        </div>
        {orders.map((order) => {
          const isActive = order.order_id === activeOrder?.order_id;
          return (
            <button
              key={order.order_id}
              type="button"
              onClick={() => {
                setSelectedId(order.order_id);
                setError(null);
              }}
              className={`w-full rounded-2xl border p-3.5 text-left transition ${
                isActive
                  ? "border-orange-400 bg-orange-50/60 shadow-sm"
                  : "border-stone-200 bg-white hover:border-stone-300"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-stone-900">
                  {order.order_id}
                </span>
                <StatusBadge status={order.status} />
              </div>
              <div className="mt-1 text-xs text-stone-500">
                {order.items
                  .map((i) => `${i.quantity}× ${i.dish_name}`)
                  .join(", ")}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-stone-400">
                <span>{new Date(order.placed_at).toLocaleString()}</span>
                <span className="font-bold text-stone-800">₹{order.total}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Live tracker detail */}
      {activeOrder && (
        <div className="rounded-2xl border border-stone-200/80 bg-white p-5 shadow-sm lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-stone-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-mono text-base font-extrabold text-stone-900">
                  {activeOrder.order_id}
                </h2>
                <StatusBadge status={activeOrder.status} />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-stone-500">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" />
                  {activeOrder.delivery_address}
                </span>
                {activeOrder.status !== "DELIVERED" &&
                  activeOrder.status !== "CANCELLED" && (
                    <span className="inline-flex items-center gap-1 font-semibold text-orange-600">
                      <Clock className="h-3.5 w-3.5" />
                      Live · ~{activeOrder.eta_remaining_minutes}m left
                    </span>
                  )}
              </div>
            </div>
            {activeOrder.can_cancel && (
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void handleCancel(activeOrder.order_id)}
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                {cancelling ? "Cancelling..." : "Cancel order"}
              </button>
            )}
          </div>

          {error && (
            <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {/* Progress stepper */}
          {activeOrder.status === "CANCELLED" ? (
            <div className="my-5 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
              <XCircle className="h-5 w-5 shrink-0" />
              <div>
                <div className="font-bold">Order Cancelled</div>
                <div>{activeOrder.cancel_reason}</div>
              </div>
            </div>
          ) : (
            <div className="my-5">
              <div className="grid grid-cols-5 gap-1">
                {LIFECYCLE_STEPS.map((step, idx) => {
                  const done = idx <= currentIdx;
                  return (
                    <div key={step.status} className="text-center">
                      <div
                        className={`mx-auto mb-1.5 flex h-7 w-7 items-center justify-center rounded-full border-2 text-[11px] font-bold transition ${
                          done
                            ? "border-emerald-500 bg-emerald-500 text-white"
                            : "border-stone-200 bg-white text-stone-400"
                        }`}
                      >
                        {done ? <CheckCircle2 className="h-4 w-4" /> : idx + 1}
                      </div>
                      <div
                        className={`text-[10px] font-semibold ${
                          done ? "text-stone-900" : "text-stone-400"
                        }`}
                      >
                        {step.label}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Items */}
          <div className="space-y-1.5 border-t border-stone-100 pt-3 text-xs">
            {activeOrder.items.map((item) => (
              <div
                key={`${activeOrder.order_id}_${item.dish_id}`}
                className="flex justify-between text-stone-700"
              >
                <span>
                  {item.quantity}× {item.dish_name}{" "}
                  <span className="text-stone-400">
                    ({item.restaurant_name})
                  </span>
                </span>
                <span className="font-medium">
                  ₹{item.unit_price * item.quantity}
                </span>
              </div>
            ))}
            <div className="flex justify-between border-t border-dashed border-stone-200 pt-2 text-sm font-bold text-stone-900">
              <span>Total paid</span>
              <span>₹{activeOrder.total}</span>
            </div>
          </div>

          {/* Timeline */}
          <div className="mt-4 space-y-2 border-t border-stone-100 pt-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-stone-400">
              Live status history
            </div>
            {activeOrder.status_history.map((h, i) => (
              <div
                key={`${h.status}_${i}`}
                className="flex items-start justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-stone-800">
                    {h.status}
                  </span>
                  <span className="ml-1.5 text-stone-500">{h.note}</span>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-stone-400">
                  {new Date(h.at).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: OrderStatus }) {
  const styles: Record<OrderStatus, string> = {
    PLACED: "bg-blue-50 text-blue-700",
    ACCEPTED: "bg-indigo-50 text-indigo-700",
    PREPARING: "bg-amber-50 text-amber-800",
    OUT_FOR_DELIVERY: "bg-orange-100 text-orange-800",
    DELIVERED: "bg-emerald-50 text-emerald-700",
    CANCELLED: "bg-rose-50 text-rose-700",
  };
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${styles[status]}`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}
