/**
 * billing.ts — Billing Period & Date Calculations
 *
 * Pure functions for computing subscription billing periods, trial dates,
 * renewal schedules, and expiration logic.
 *
 * ZERO external dependencies. Works in any JavaScript runtime.
 */

import type { BillingCycle, BillingPeriod, BillingPeriodOptions } from "./types.js";

// =============================================================================
// PERIOD CALCULATION
// =============================================================================

/**
 * Calculate the end date of a billing period based on the start date and cycle.
 *
 * Rules:
 * - monthly: add 1 month
 * - yearly: add 1 year
 * - biweekly: add 14 days
 *
 * @param options - Billing cycle and start date
 * @returns Object with start, end, and duration
 *
 * @example
 * calculateBillingPeriod({ billingCycle: "monthly", startDate: new Date("2026-01-15") })
 * // → { start: Date("2026-01-15"), end: Date("2026-02-15"), durationDays: 31 }
 */
export function calculateBillingPeriod(options: BillingPeriodOptions): BillingPeriod {
  const { billingCycle, startDate } = options;
  const start = new Date(startDate);
  const end = new Date(start);

  switch (billingCycle) {
    case "monthly":
      end.setMonth(end.getMonth() + 1);
      break;
    case "yearly":
      end.setFullYear(end.getFullYear() + 1);
      break;
    case "biweekly":
      end.setDate(end.getDate() + 14);
      break;
    default:
      throw new Error(`Unknown billing cycle: ${billingCycle}`);
  }

  const durationMs = end.getTime() - start.getTime();
  const durationDays = Math.round(durationMs / (1000 * 60 * 60 * 24));

  return { start, end, durationDays };
}

/**
 * Calculate the next billing period for a subscription renewal.
 *
 * @param currentPeriodEnd - End date of the current period (ISO string)
 * @param billingCycle - Monthly, yearly, or biweekly
 * @returns The next period's end date
 */
export function calculateNextRenewalDate(
  currentPeriodEnd: string,
  billingCycle: BillingCycle
): Date {
  const endDate = new Date(currentPeriodEnd);

  switch (billingCycle) {
    case "monthly":
      endDate.setMonth(endDate.getMonth() + 1);
      break;
    case "yearly":
      endDate.setFullYear(endDate.getFullYear() + 1);
      break;
    case "biweekly":
      endDate.setDate(endDate.getDate() + 14);
      break;
  }

  return endDate;
}

/**
 * Calculate trial start and end dates.
 *
 * @param trialDays - Number of days for the trial (0 = no trial)
 * @param startFrom - Date to start the trial from (defaults to now)
 * @returns Object with trialStart and trialEnd ISO strings
 */
export function calculateTrialDates(
  trialDays: number,
  startFrom: Date = new Date()
): { trialStart: string; trialEnd: string } {
  const trialStart = new Date(startFrom);
  const trialEnd = new Date(trialStart);
  trialEnd.setDate(trialEnd.getDate() + trialDays);

  return {
    trialStart: trialStart.toISOString(),
    trialEnd: trialEnd.toISOString(),
  };
}

// =============================================================================
// GRACE PERIOD
// =============================================================================

/**
 * Calculate grace period end date.
 * Typically 3-7 days after the billing period ends for past_due subscriptions.
 *
 * @param periodEnd - End of the current billing period (ISO string)
 * @param graceDays - Number of grace days (default: 3)
 * @returns ISO string of grace period end
 */
export function calculateGracePeriodEnd(
  periodEnd: string,
  graceDays: number = 3
): string {
  const end = new Date(periodEnd);
  end.setDate(end.getDate() + graceDays);
  return end.toISOString();
}

// =============================================================================
// RENEWAL DETECTION
// =============================================================================

/**
 * Check if a subscription is due for renewal within a given window.
 *
 * @param renewsAt - When the subscription renews (ISO string)
 * @param hoursWindow - How many hours ahead to check (default: 24)
 * @param now - Reference time (defaults to current time)
 * @returns true if renewal should be triggered
 */
export function isRenewalDue(
  renewsAt: string,
  hoursWindow: number = 24,
  now: Date = new Date()
): boolean {
  const renewalTime = new Date(renewsAt);
  const windowStart = now;
  const windowEnd = new Date(now);
  windowEnd.setHours(windowEnd.getHours() + hoursWindow);

  // Renewal is due if it's within the window AND hasn't passed yet
  return renewalTime >= windowStart && renewalTime <= windowEnd;
}

/**
 * Check if a subscription has already passed its renewal date.
 *
 * @param renewsAt - When the subscription was supposed to renew (ISO string)
 * @param now - Reference time (defaults to current time)
 * @returns true if the renewal date has passed
 */
export function isRenewalOverdue(renewsAt: string, now: Date = new Date()): boolean {
  return new Date(renewsAt) < now;
}

// =============================================================================
// EXPIRATION DETECTION
// =============================================================================

/**
 * Check if a trial subscription has expired.
 *
 * @param trialEnd - Trial end date (ISO string)
 * @param now - Reference time (defaults to current time)
 * @returns true if trial has ended
 */
export function isTrialExpired(trialEnd: string, now: Date = new Date()): boolean {
  return new Date(trialEnd) < now;
}

/**
 * Check if a cancelled subscription's period has ended.
 *
 * @param currentPeriodEnd - End of current period (ISO string)
 * @param now - Reference time (defaults to current time)
 * @returns true if the period has ended and subscription should be finalized as cancelled
 */
export function isCancellationPeriodEnded(
  currentPeriodEnd: string,
  now: Date = new Date()
): boolean {
  return new Date(currentPeriodEnd) < now;
}

// =============================================================================
// REMAINING TIME
// =============================================================================

/**
 * Calculate how many days remain in the current billing period.
 *
 * @param periodEnd - End of current period (ISO string)
 * @param now - Reference time (defaults to current time)
 * @returns Number of days remaining (can be negative if expired)
 */
export function daysRemainingInPeriod(
  periodEnd: string,
  now: Date = new Date()
): number {
  const end = new Date(periodEnd);
  const diffMs = end.getTime() - now.getTime();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

/**
 * Calculate how many days have passed since a date.
 *
 * @param startDate - Start date (ISO string)
 * @param now - Reference time (defaults to current time)
 * @returns Number of days elapsed
 */
export function daysSince(startDate: string, now: Date = new Date()): number {
  const start = new Date(startDate);
  const diffMs = now.getTime() - start.getTime();
  return Math.floor(diffMs / (1000 * 60 * 60 * 24));
}

// =============================================================================
// DETERMINISTIC RENEWAL KEY
// =============================================================================

/**
 * Build a deterministic input string for renewal idempotency keys.
 * Same user + subscription + period always produces the same input,
 * which leads to the same idempotency key (via SHA-256).
 *
 * @param userId - User ID
 * @param subscriptionId - Subscription ID
 * @param periodStart - Start of the billing period (ISO string)
 * @returns A string suitable for hashing
 */
export function buildRenewalKeyInput(
  userId: string,
  subscriptionId: string,
  periodStart: string
): string {
  return `${userId}:${subscriptionId}:${periodStart}`;
}
