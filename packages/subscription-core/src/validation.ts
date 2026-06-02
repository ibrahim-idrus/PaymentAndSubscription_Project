/**
 * validation.ts — Validation Rules for Plans, Orders, and Subscriptions
 *
 * Pure functions for validating business rules before mutations.
 * Returns boolean or throws with descriptive messages.
 *
 * ZERO external dependencies.
 */

import type { Plan, Order, Subscription, BillingCycle } from "./types.js";

// =============================================================================
// PLAN VALIDATION
// =============================================================================

/**
 * Validate a plan's configuration.
 *
 * @param plan - Plan to validate
 * @returns Object with isValid flag and array of error messages
 */
export function validatePlan(plan: Plan): { isValid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!plan.name || plan.name.trim().length === 0) {
    errors.push("Plan name is required");
  }

  if (plan.name && plan.name.length > 100) {
    errors.push("Plan name must be 100 characters or less");
  }

  if (plan.price < 0) {
    errors.push("Plan price cannot be negative");
  }

  if (!plan.currency || plan.currency.length !== 3) {
    errors.push("Currency must be a valid 3-letter ISO 4217 code");
  }

  const validCycles: BillingCycle[] = ["monthly", "yearly", "biweekly"];
  if (!validCycles.includes(plan.billingCycle)) {
    errors.push(`Billing cycle must be one of: ${validCycles.join(", ")}`);
  }

  if (plan.trialDays < 0) {
    errors.push("Trial days cannot be negative");
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}

/**
 * Assert that a plan is valid. Throws if not.
 *
 * @param plan - Plan to validate
 * @throws Error with validation message
 */
export function assertValidPlan(plan: Plan): void {
  const result = validatePlan(plan);
  if (!result.isValid) {
    throw new Error(`Invalid plan: ${result.errors.join("; ")}`);
  }
}

// =============================================================================
// ORDER VALIDATION
// =============================================================================

/**
 * Validate an order before creation.
 *
 * @param order - Order to validate
 * @returns Object with isValid flag and array of error messages
 */
export function validateOrder(order: Order): { isValid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!order.userId) {
    errors.push("Order must have a userId");
  }

  if (order.amount <= 0) {
    errors.push("Order amount must be greater than 0");
  }

  if (!order.currency || order.currency.length !== 3) {
    errors.push("Currency must be a valid 3-letter ISO 4217 code");
  }

  if (!order.idempotencyKey || order.idempotencyKey.length < 8) {
    errors.push("Idempotency key is required and must be at least 8 characters");
  }

  const validStatuses = ["pending", "paid", "failed", "expired", "refunded"];
  if (!validStatuses.includes(order.status)) {
    errors.push(`Order status must be one of: ${validStatuses.join(", ")}`);
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}

/**
 * Assert that an order is valid. Throws if not.
 */
export function assertValidOrder(order: Order): void {
  const result = validateOrder(order);
  if (!result.isValid) {
    throw new Error(`Invalid order: ${result.errors.join("; ")}`);
  }
}

// =============================================================================
// SUBSCRIPTION VALIDATION
// =============================================================================

/**
 * Validate a subscription before creation or update.
 *
 * @param subscription - Subscription to validate
 * @returns Object with isValid flag and array of error messages
 */
export function validateSubscription(subscription: Subscription): {
  isValid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (!subscription.userId) {
    errors.push("Subscription must have a userId");
  }

  if (!subscription.planId) {
    errors.push("Subscription must have a planId");
  }

  const validStatuses = [
    "trialing",
    "active",
    "past_due",
    "cancelled",
    "suspended",
    "expired",
  ];
  if (!validStatuses.includes(subscription.status)) {
    errors.push(`Subscription status must be one of: ${validStatuses.join(", ")}`);
  }

  // Period validation
  const periodStart = new Date(subscription.currentPeriodStart);
  const periodEnd = new Date(subscription.currentPeriodEnd);

  if (isNaN(periodStart.getTime())) {
    errors.push("currentPeriodStart must be a valid date");
  }

  if (isNaN(periodEnd.getTime())) {
    errors.push("currentPeriodEnd must be a valid date");
  }

  if (periodEnd <= periodStart) {
    errors.push("currentPeriodEnd must be after currentPeriodStart");
  }

  // Trial validation
  if (subscription.trialStart && subscription.trialEnd) {
    const trialStart = new Date(subscription.trialStart);
    const trialEnd = new Date(subscription.trialEnd);

    if (trialEnd <= trialStart) {
      errors.push("trialEnd must be after trialStart");
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}

/**
 * Assert that a subscription is valid. Throws if not.
 */
export function assertValidSubscription(subscription: Subscription): void {
  const result = validateSubscription(subscription);
  if (!result.isValid) {
    throw new Error(`Invalid subscription: ${result.errors.join("; ")}`);
  }
}

// =============================================================================
// CURRENCY VALIDATION
// =============================================================================

/** Known valid ISO 4217 currency codes */
export const VALID_CURRENCIES = new Set([
  "IDR",
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "SGD",
  "AUD",
  "CAD",
  "CHF",
  "CNY",
  "HKD",
  "KRW",
  "MYR",
  "THB",
  "VND",
  "PHP",
  "INR",
]);

/**
 * Check if a currency code is valid.
 *
 * @param currency - 3-letter currency code
 * @returns true if the currency is recognized
 */
export function isValidCurrency(currency: string): boolean {
  return VALID_CURRENCIES.has(currency.toUpperCase());
}

/**
 * Assert that a currency code is valid. Throws if not.
 *
 * @param currency - 3-letter currency code
 * @throws Error if currency is not recognized
 */
export function assertValidCurrency(currency: string): void {
  if (!isValidCurrency(currency)) {
    throw new Error(
      `Invalid currency: "${currency}". Must be a valid ISO 4217 code. ` +
        `Supported: ${Array.from(VALID_CURRENCIES).join(", ")}`
    );
  }
}

// =============================================================================
// IDEMPOTENCY KEY VALIDATION
// =============================================================================

/**
 * Validate an idempotency key format.
 *
 * @param key - The idempotency key to validate
 * @returns true if the key looks valid
 */
export function isValidIdempotencyKey(key: string): boolean {
  if (!key || typeof key !== "string") return false;
  if (key.length < 8) return false;
  // Should not contain dangerous characters
  if (/[<>\"'&]/.test(key)) return false;
  return true;
}
