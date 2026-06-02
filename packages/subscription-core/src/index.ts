/**
 * index.ts — @payflow/subscription-core
 *
 * Pure business logic for subscription management.
 * Zero infrastructure dependencies. Use anywhere.
 *
 * WHAT'S INCLUDED:
 * - Domain types (Subscription, Plan, Order, etc.)
 * - Subscription state machine (valid transitions, lifecycle rules)
 * - Billing calculations (periods, trials, renewals, grace periods)
 * - Pricing logic (proration, discounts, tax, formatting)
 * - Idempotency helpers (key generation, deterministic keys)
 * - Validation rules (plans, orders, subscriptions, currencies)
 */

// =============================================================================
// TYPES
// =============================================================================

export type {
  // Enums
  BillingCycle,
  SubscriptionStatus,
  OrderStatus,
  AuditAction,
  EntityType,
  WebhookEventType,
  CustomerType,

  // Entities
  Plan,
  User,
  Subscription,
  Order,
  Customer,
  CustomerInvoice,
  Receipt,
  WebhookEvent,
  AuditLog,
  ApiKey,

  // Views
  ActiveSubscriptionView,
  RenewalsDueView,
  UserPaymentSummaryView,

  // Jobs
  PaymentJob,
  SubscriptionJob,
  NotificationJob,

  // Config/Options
  BillingPeriod,
  BillingPeriodOptions,
  ProrationOptions,
} from "./types.js";

// =============================================================================
// STATE MACHINE
// =============================================================================

export {
  VALID_SUBSCRIPTION_TRANSITIONS,
  VALID_ORDER_TRANSITIONS,
  TERMINAL_ORDER_STATUSES,
  STATUS_TRANSITION_ACTION,
  canTransition,
  getValidNextStatuses,
  assertValidTransition,
  getTransitionAction,
  isTerminalOrderStatus,
  canTransitionOrder,
  assertValidOrderTransition,
  isSubscriptionLive,
  canCancelSubscription,
  canRenewSubscription,
  shouldExpireSubscription,
} from "./state-machine.js";

// =============================================================================
// BILLING
// =============================================================================

export {
  calculateBillingPeriod,
  calculateNextRenewalDate,
  calculateTrialDates,
  calculateGracePeriodEnd,
  isRenewalDue,
  isRenewalOverdue,
  isTrialExpired,
  isCancellationPeriodEnded,
  daysRemainingInPeriod,
  daysSince,
  buildRenewalKeyInput,
} from "./billing.js";

// =============================================================================
// PRICING
// =============================================================================

export {
  toCents,
  fromCents,
  calculateProration,
  calculatePlanChangeDifferential,
  calculateTrialAdjustedAmount,
  CURRENCY_FORMATS,
  formatAmount,
  toPaymentApiAmount,
  applyDiscount,
  addTax,
  splitTax,
} from "./pricing.js";

// =============================================================================
// IDEMPOTENCY
// =============================================================================

export {
  generateIdempotencyKey,
  deterministicKey,
  buildRenewalIdempotencyKey,
} from "./idempotency.js";

// =============================================================================
// VALIDATION
// =============================================================================

export {
  validatePlan,
  assertValidPlan,
  validateOrder,
  assertValidOrder,
  validateSubscription,
  assertValidSubscription,
  VALID_CURRENCIES,
  isValidCurrency,
  assertValidCurrency,
  isValidIdempotencyKey,
} from "./validation.js";
