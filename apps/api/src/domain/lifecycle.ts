import { CANCELLABLE_STATUSES, type OrderStatus } from "./constants.js";

export interface StatusHistoryEntry {
  status: OrderStatus;
  at: string;
  note: string;
}

export interface SimulationTimings {
  acceptedAfter: number;
  preparingAfter: number;
  outForDeliveryAfter: number;
  deliveredAfter: number;
}

const ORDERED_PROGRESSION: {
  status: Exclude<OrderStatus, "CANCELLED">;
  note: string;
}[] = [
  { status: "PLACED", note: "Order received by Twiggy" },
  { status: "ACCEPTED", note: "Restaurant accepted your order" },
  { status: "PREPARING", note: "Kitchen is preparing your food" },
  { status: "OUT_FOR_DELIVERY", note: "Delivery partner picked up your order" },
  { status: "DELIVERED", note: "Order delivered — enjoy your meal!" },
];

export function computeSimulatedStatus(
  placedAt: Date,
  now: Date,
  timings: SimulationTimings
): Exclude<OrderStatus, "CANCELLED"> {
  const elapsedSec = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  if (elapsedSec >= timings.deliveredAfter) return "DELIVERED";
  if (elapsedSec >= timings.outForDeliveryAfter) return "OUT_FOR_DELIVERY";
  if (elapsedSec >= timings.preparingAfter) return "PREPARING";
  if (elapsedSec >= timings.acceptedAfter) return "ACCEPTED";
  return "PLACED";
}

export function buildStatusHistory(
  placedAt: Date,
  currentStatus: OrderStatus,
  existingHistory: readonly StatusHistoryEntry[],
  timings: SimulationTimings,
  now: Date
): { status: OrderStatus; history: StatusHistoryEntry[]; changed: boolean } {
  if (currentStatus === "CANCELLED" || currentStatus === "DELIVERED") {
    return { status: currentStatus, history: [...existingHistory], changed: false };
  }

  const nextStatus = computeSimulatedStatus(placedAt, now, timings);
  const existingSet = new Set(existingHistory.map((h) => h.status));
  const history = [...existingHistory];

  const thresholdMap: Record<Exclude<OrderStatus, "CANCELLED">, number> = {
    PLACED: 0,
    ACCEPTED: timings.acceptedAfter,
    PREPARING: timings.preparingAfter,
    OUT_FOR_DELIVERY: timings.outForDeliveryAfter,
    DELIVERED: timings.deliveredAfter,
  };

  let changed = nextStatus !== currentStatus;
  for (const step of ORDERED_PROGRESSION) {
    const stepTime = new Date(placedAt.getTime() + thresholdMap[step.status] * 1000);
    if (!existingSet.has(step.status) && stepTime.getTime() <= now.getTime()) {
      history.push({
        status: step.status,
        at: stepTime.toISOString(),
        note: step.note,
      });
      changed = true;
    }
    if (step.status === nextStatus) break;
  }

  return { status: nextStatus, history, changed };
}

export function isCancellable(status: OrderStatus): boolean {
  return CANCELLABLE_STATUSES.has(status);
}

export function computeEtaRemainingMinutes(
  etaMinutes: number,
  placedAt: Date,
  status: OrderStatus,
  now: Date
): number {
  if (status === "DELIVERED" || status === "CANCELLED") return 0;
  const elapsedMin = Math.max(0, (now.getTime() - placedAt.getTime()) / 60000);
  return Math.max(1, Math.ceil(etaMinutes - elapsedMin));
}
