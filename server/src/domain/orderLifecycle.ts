import { config } from "../config.js";
import type { OrderStatus } from "./types.js";

export const ORDER_STAGES: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

/**
 * Deterministic, restart-safe order simulator.
 * Instead of relying solely on in-memory setTimeout calls (which vanish on server restart),
 * the current stage is derived directly from (now - placedAt) / stageSeconds.
 */
export function computeSimulatedStatus(
  storedStatus: OrderStatus,
  placedAtIso: string,
  nowMs: number = Date.now(),
  stageSeconds: number = config.orderStageSeconds
): OrderStatus {
  if (storedStatus === "CANCELLED" || storedStatus === "DELIVERED") {
    return storedStatus;
  }

  const placedMs = new Date(placedAtIso).getTime();
  if (!Number.isFinite(placedMs)) return storedStatus;

  const elapsedSeconds = Math.max(0, (nowMs - placedMs) / 1000);
  const stageIndex = Math.min(
    ORDER_STAGES.length - 1,
    Math.floor(elapsedSeconds / Math.max(1, stageSeconds))
  );

  const storedIndex = ORDER_STAGES.indexOf(storedStatus);
  const effectiveIndex = Math.max(storedIndex, stageIndex);
  return ORDER_STAGES[effectiveIndex];
}

export function canCancelOrder(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}

export function buildStatusTimeline(status: OrderStatus) {
  if (status === "CANCELLED") {
    return ORDER_STAGES.map((stage) => ({
      status: stage,
      completed: stage === "PLACED",
      active: false,
    }));
  }

  const currentIdx = ORDER_STAGES.indexOf(status);
  return ORDER_STAGES.map((stage, idx) => ({
    status: stage,
    completed: idx < currentIdx || status === "DELIVERED",
    active: idx === currentIdx && status !== "DELIVERED",
  }));
}
