/**
 * state-machine.ts — Subscription State Machine
 *
 * Pure business logic defining valid state transitions for subscriptions.
 * No database calls. No external services. Just rules.
 *
 * WHY THIS EXISTS:
 * Subscription status changes must follow strict rules. For example:
 * - You can't "activate" a subscription that's already "cancelled"
 * - You can't "renew" a "trialing" subscription
 * - "past_due" can become "active" (user pays) or "expired" (grace period ends)
 *
 * By centralizing these rules, every worker follows the same logic.
 */

import type { SubscriptionStatus, OrderStatus, AuditAction } from "./types.js";

// =============================================================================
// STATE TRANSITION RULES
// =============================================================================

/**
 * Map of valid transitions.
 * Key = current status
 * Value = array of statuses you can transition TO
 */
export const VALID_SUBSCRIPTION_TRANSITIONS: Record<
  SubscriptionStatus,
  readonly SubscriptionStatus[]
> = {
  trialing: ["active", "expired", "cancelled"],
  active: ["past_due", "cancelled", "suspended"],
  past_due: ["active", "expired", "cancelled"],
  cancelled: ["active"], // Re-activation (e.g., user re-subscribes)
  suspended: ["active", "cancelled", "expired"],
  expired: ["active"], // User can re-subscribe after expiry
};

/**
 * Map of which action triggers which transition.
 * Used for audit logging and reasoning about changes.
 */
export const STATUS_TRANSITION_ACTION: Partial<Record<
  `${SubscriptionStatus}->${SubscriptionStatus}`,
  AuditAction
>> = {
  "trialing->active": "status_changed",
  "trialing->expired": "status_changed",
  "trialing->cancelled": "cancelled",
  "active->past_due": "status_changed",
  "active->cancelled": "cancelled",
  "active->suspended": "status_changed",
  "past_due->active": "status_changed",
  "past_due->expired": "status_changed",
  "past_due->cancelled": "cancelled",
  "cancelled->active": "status_changed",
  "suspended->active": "status_changed",
  "suspended->cancelled": "cancelled",
  "suspended->expired": "status_changed",
  "expired->active": "status_changed",
};

// =============================================================================
// VALIDATION FUNCTIONS
// =============================================================================

/**
 * Check if a subscription status transition is valid.
 *
 * @param from - Current status
 * @param to   - Desired new status
 * @returns true if the transition is allowed
 *
 * @example
 * canTransition("trialing", "active"); // → true
 * canTransition("cancelled", "past_due"); // → false (not allowed)
 */
export function canTransition(
  from: SubscriptionStatus,
  to: SubscriptionStatus
): boolean {
  if (from === to) return true; // Idempotent: same status is always valid
  const allowed = VALID_SUBSCRIPTION_TRANSITIONS[from];
  return allowed.includes(to);
}

/**
 * Get the list of valid next statuses for a given current status.
 *
 * @param status - Current subscription status
 * @returns Array of valid next statuses
 */
export function getValidNextStatuses(
  status: SubscriptionStatus
): SubscriptionStatus[] {
  return [...VALID_SUBSCRIPTION_TRANSITIONS[status]];
}

/**
 * Assert that a transition is valid. Throws if not.
 *
 * @param from - Current status
 * @param to   - Desired new status
 * @throws Error with descriptive message if transition is invalid
 */
export function assertValidTransition(
  from: SubscriptionStatus,
  to: SubscriptionStatus
): void {
  if (!canTransition(from, to)) {
    const valid = getValidNextStatuses(from).join(", ");
    throw new Error(
      `Invalid subscription transition: "${from}" → "${to}". ` +
        `Valid next statuses from "${from}" are: ${valid}`
    );
  }
}

/**
 * Determine the audit action for a state transition.
 *
 * @param from - Previous status
 * @param to   - New status
 * @returns The audit action to record
 */
export function getTransitionAction(
  from: SubscriptionStatus,
  to: SubscriptionStatus
): AuditAction {
  if (from === to) return "updated";
  const key = `${from}->${to}` as const;
  return STATUS_TRANSITION_ACTION[key] ?? "status_changed";
}

// =============================================================================
// ORDER STATUS LOGIC
// =============================================================================

/**
 * Terminal order statuses — once reached, the order should not change again.
 */
export const TERMINAL_ORDER_STATUSES: readonly OrderStatus[] = [
  "paid",
  "failed",
  "expired",
  "refunded",
];

/**
 * Check if an order status is terminal (final).
 *
 * @param status - Order status to check
 * @returns true if the status is terminal
 */
export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return TERMINAL_ORDER_STATUSES.includes(status);
}

/**
 * Valid transitions for order status.
 */
export const VALID_ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending: ["paid", "failed", "expired"],
  paid: ["refunded"],
  failed: [],
  expired: [],
  refunded: [],
};

/**
 * Check if an order status transition is valid.
 */
export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return true;
  return VALID_ORDER_TRANSITIONS[from].includes(to);
}

/**
 * Assert that an order transition is valid. Throws if not.
 */
export function assertValidOrderTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransitionOrder(from, to)) {
    const valid = VALID_ORDER_TRANSITIONS[from].join(", ") || "(none)";
    throw new Error(
      `Invalid order transition: "${from}" → "${to}". ` +
        `Valid next statuses from "${from}" are: ${valid}`
    );
  }
}

// =============================================================================
// LIFECYCLE HELPERS
// =============================================================================

/**
 * Determine if a subscription is currently active and valid.
 * A subscription is "live" if it's in active, trialing, or past_due state.
 *
 * @param status - Subscription status
 * @returns true if the subscription grants access to the service
 */
export function isSubscriptionLive(status: SubscriptionStatus): boolean {
  return status === "active" || status === "trialing" || status === "past_due";
}

/**
 * Determine if a subscription can be cancelled by the user.
 *
 * @param status - Current status
 * @param cancelAtPeriodEnd - Whether already scheduled for cancellation
 * @returns true if user can initiate cancellation
 */
export function canCancelSubscription(
  status: SubscriptionStatus,
  cancelAtPeriodEnd: boolean
): boolean {
  if (cancelAtPeriodEnd) return false; // Already cancelling
  return status === "active" || status === "trialing" || status === "past_due";
}

/**
 * Determine if a subscription can be renewed (manually or automatically).
 *
 * @param status - Current status
 * @returns true if renewal is meaningful
 */
export function canRenewSubscription(status: SubscriptionStatus): boolean {
  return status === "active" || status === "past_due";
}

/**
 * Determine if a subscription should be marked expired.
 *
 * @param status - Current status
 * @param periodEnd - End of current period (ISO string)
 * @param gracePeriodEnd - End of grace period (ISO string, optional)
 * @returns true if the subscription has passed its valid period
 */
export function shouldExpireSubscription(
  status: SubscriptionStatus,
  periodEnd: string,
  gracePeriodEnd?: string | null
): boolean {
  if (status === "trialing") {
    // Trial subscriptions expire when trial ends
    return new Date() > new Date(periodEnd);
  }
  if (status === "past_due") {
    // past_due expires when grace period ends (or period end if no grace)
    const cutoff = gracePeriodEnd ? new Date(gracePeriodEnd) : new Date(periodEnd);
    return new Date() > cutoff;
  }
  return false;
}
