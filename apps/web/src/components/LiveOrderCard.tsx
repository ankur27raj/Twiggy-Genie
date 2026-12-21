import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Package, XCircle } from "lucide-react";
import type { OrderStatus, OrderView } from "../types";
import {
  API_BASE_URL,
  cancelOrder,
  extractApiError,
  getStoredToken,
} from "../lib/api";
import { streamSse } from "../lib/sse";

const STEPS: { status: OrderStatus; label: string }[] = [
  { status: "PLACED", label: "Placed" },
  { status: "ACCEPTED", label: "Accepted" },
  { status: "PREPARING", label: "Preparing" },
  { status: "OUT_FOR_DELIVERY", label: "On the way" },
  { status: "DELIVERED", label: "Delivered" },
];

interface LiveOrderCardProps {
  order: OrderView;
  onOrderUpdated: (order: OrderView) => void;
  onOpenOrdersTab?: () => void;
}

/**
 * Compact SSE-driven live order tracking card embedded directly inside Genie Chat (G3).
 * Subscribes to GET /api/orders/:id/stream using Authorization: Bearer <token>.
 */
export function LiveOrderCard({
  order,
  onOrderUpdated,
  onOpenOrdersTab,
}: LiveOrderCardProps) {
  const [liveOrder, setLiveOrder] = useState<OrderView>(order);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLiveOrder(order);
  }, [order]);

  useEffect(() => {
    if (
      liveOrder.status === "DELIVERED" ||
      liveOrder.status === "CANCELLED"
    ) {
      return;
    }
    const token = getStoredToken();
    if (!token) return;

    const controller = new AbortController();
    void streamSse(`${API_BASE_URL}/api/orders/${liveOrder.order_id}/stream`, {
      token,
      signal: controller.signal,
      onEvent: ({ event, data }) => {
        if ((event === "status" || event === "done") && data) {
          const next = data as OrderView;
          setLiveOrder(next);
          onOrderUpdated(next);
        } else if (event === "heartbeat" && data) {
          const hb = data as { eta_remaining_minutes?: number };
          if (typeof hb.eta_remaining_minutes === "number") {
            setLiveOrder((prev) => ({
              ...prev,
              eta_remaining_minutes: hb.eta_remaining_minutes!,
            }));
          }
        }
      },
    }).catch(() => {
      // Ignore abort errors
    });

    return () => controller.abort();
  }, [liveOrder.order_id, liveOrder.status, onOrderUpdated]);

  const handleCancel = async () => {
    setCancelling(true);
    setError(null);
    try {
      const updated = await cancelOrder(
        liveOrder.order_id,
        "Cancelled from Genie chat"
      );
      setLiveOrder(updated);
      onOrderUpdated(updated);
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setCancelling(false);
    }
  };

  const currentIdx = STEPS.findIndex((s) => s.status === liveOrder.status);
  const isFinal =
    liveOrder.status === "DELIVERED" || liveOrder.status === "CANCELLED";
  const latestNote =
    liveOrder.status_history?.[liveOrder.status_history.length - 1]?.note;

  return (
    <div className="mx-3 mb-2 rounded-2xl border border-orange-200 bg-gradient-to-r from-orange-50/90 via-amber-50/60 to-white p-3.5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-500 text-white">
            <Package className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-stone-900">
                {liveOrder.order_id}
              </span>
              {!isFinal && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-600" />
                  LIVE
                </span>
              )}
              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-stone-700 ring-1 ring-stone-200">
                {liveOrder.status.replace(/_/g, " ")}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-stone-500">
              ₹{liveOrder.total}
              {!isFinal && (
                <span className="ml-2 inline-flex items-center gap-1 font-medium text-orange-700">
                  <Clock className="h-3 w-3" />~{liveOrder.eta_remaining_minutes}m
                  left
                </span>
              )}
              {latestNote && <span className="ml-2">· {latestNote}</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {liveOrder.can_cancel && (
            <button
              type="button"
              disabled={cancelling}
              onClick={() => void handleCancel()}
              className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
            >
              {cancelling ? "Cancelling..." : "Cancel"}
            </button>
          )}
          {onOpenOrdersTab && (
            <button
              type="button"
              onClick={onOpenOrdersTab}
              className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-50"
            >
              Details
            </button>
          )}
        </div>
      </div>

      {liveOrder.status === "CANCELLED" ? (
        <div className="mt-2.5 flex items-center gap-1.5 text-[11px] font-medium text-rose-700">
          <XCircle className="h-3.5 w-3.5" />
          Order cancelled{liveOrder.cancel_reason ? ` — ${liveOrder.cancel_reason}` : ""}
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-5 gap-1">
          {STEPS.map((step, idx) => {
            const done = idx <= currentIdx;
            return (
              <div key={step.status} className="space-y-1">
                <div
                  className={`h-1.5 rounded-full transition-all duration-500 ${
                    done ? "bg-emerald-500" : "bg-stone-200"
                  }`}
                />
                <div
                  className={`flex items-center gap-0.5 text-[10px] font-semibold ${
                    done ? "text-stone-800" : "text-stone-400"
                  }`}
                >
                  {done && <CheckCircle2 className="h-2.5 w-2.5 text-emerald-600" />}
                  {step.label}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {error && (
        <div className="mt-2 text-[11px] font-medium text-rose-600">{error}</div>
      )}
    </div>
  );
}
