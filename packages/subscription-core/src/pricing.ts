/**
 * pricing.ts — Price Calculations, Proration & Currency Formatting
 *
 * Pure functions for computing amounts, handling proration,
 * and formatting currencies for display.
 *
 * ZERO external dependencies. Works in any JavaScript runtime.
 */

import type { BillingCycle, ProrationOptions } from "./types.js";

// =============================================================================
// AMOUNT NORMALIZATION
// =============================================================================

/**
 * Convert a decimal price (e.g., 99.99) to integer cents (9999).
 * Most payment APIs require amounts in the smallest currency unit.
 *
 * @param decimalAmount - Price in decimal form (e.g., 99.99)
 * @returns Integer amount in cents (e.g., 9999)
 *
 * @example
 * toCents(99.99); // → 9999
 * toCents(100);   // → 10000
 */
export function toCents(decimalAmount: number): number {
  return Math.round(decimalAmount * 100);
}

/**
 * Convert integer cents back to decimal for display.
 *
 * @param cents - Amount in smallest unit (e.g., 9999)
 * @returns Decimal amount (e.g., 99.99)
 *
 * @example
 * fromCents(9999);  // → 99.99
 * fromCents(10000); // → 100
 */
export function fromCents(cents: number): number {
  return cents / 100;
}

// =============================================================================
// PRORATION
// =============================================================================

/**
 * Calculate a prorated amount based on days used vs. days in period.
 *
 * Use case: User upgrades plan mid-cycle and should only pay
 * the difference for remaining days.
 *
 * Formula: (planPrice / daysInPeriod) * daysRemaining
 *
 * @param options - Proration inputs
 * @returns Prorated amount in same unit as input (cents if input was cents)
 *
 * @example
 * // User used 10 days of a 30-day monthly plan, upgrading from $30 to $50
 * // Remaining value of old plan: (30/30) * 20 = $20
 * // New plan prorated: (50/30) * 20 = $33.33
 * // Amount to charge: $33.33 - $20 = $13.33
 */
export function calculateProration(options: ProrationOptions): number {
  const { planPrice, billingCycle, daysUsed, daysInPeriod, currency } = options;

  if (daysInPeriod <= 0) {
    throw new Error("daysInPeriod must be positive");
  }
  if (daysUsed < 0 || daysUsed > daysInPeriod) {
    throw new Error("daysUsed must be between 0 and daysInPeriod");
  }

  const daysRemaining = daysInPeriod - daysUsed;
  const dailyRate = planPrice / daysInPeriod;
  const prorated = Math.round(dailyRate * daysRemaining);

  return prorated;
}

/**
 * Calculate the upgrade/downgrade differential between two plans.
 *
 * @param oldPlanPrice - Price of current plan (in cents)
 * @param oldPlanCycle - Billing cycle of current plan
 * @param newPlanPrice - Price of new plan (in cents)
 * @param newPlanCycle - Billing cycle of new plan
 * @param daysUsed - Days already consumed in current period
 * @param daysInPeriod - Total days in current period
 * @returns Amount to charge (positive) or refund (negative) in cents
 */
export function calculatePlanChangeDifferential(
  oldPlanPrice: number,
  oldPlanCycle: BillingCycle,
  newPlanPrice: number,
  newPlanCycle: BillingCycle,
  daysUsed: number,
  daysInPeriod: number
): number {
  // Calculate remaining value of old plan
  const oldDailyRate = oldPlanPrice / daysInPeriod;
  const remainingOldValue = Math.round(oldDailyRate * (daysInPeriod - daysUsed));

  // Calculate prorated cost of new plan for remaining period
  const newDailyRate = newPlanPrice / daysInPeriod;
  const proratedNewCost = Math.round(newDailyRate * (daysInPeriod - daysUsed));

  // User pays the difference
  return proratedNewCost - remainingOldValue;
}

// =============================================================================
// TRIAL PRICE
// =============================================================================

/**
 * Calculate the amount to charge for a subscription with trial.
 * During trial: $0. After trial: full price.
 *
 * @param planPrice - Full plan price (cents)
 * @param trialDays - Number of trial days
 * @param daysSinceStart - Days since subscription started
 * @returns Amount to charge (0 if still in trial)
 */
export function calculateTrialAdjustedAmount(
  planPrice: number,
  trialDays: number,
  daysSinceStart: number
): number {
  if (daysSinceStart < trialDays) {
    return 0; // Still in trial
  }
  return planPrice;
}

// =============================================================================
// CURRENCY FORMATTING
// =============================================================================

/**
 * Currency formatting configuration.
 */
export const CURRENCY_FORMATS: Record<
  string,
  { locale: string; currency: string; symbol: string; decimals: number }
> = {
  IDR: { locale: "id-ID", currency: "IDR", symbol: "Rp", decimals: 0 },
  USD: { locale: "en-US", currency: "USD", symbol: "$", decimals: 2 },
  EUR: { locale: "de-DE", currency: "EUR", symbol: "€", decimals: 2 },
  GBP: { locale: "en-GB", currency: "GBP", symbol: "£", decimals: 2 },
  JPY: { locale: "ja-JP", currency: "JPY", symbol: "¥", decimals: 0 },
};

/**
 * Format an amount for human-readable display.
 *
 * @param amount - Amount in smallest currency unit (cents)
 * @param currency - ISO 4217 currency code
 * @returns Formatted string (e.g., "Rp 99.000" or "$99.00")
 *
 * @example
 * formatAmount(99000, "IDR"); // → "Rp 99.000"
 * formatAmount(9900, "USD");  // → "$99.00"
 * formatAmount(100, "JPY");   // → "¥100"
 */
export function formatAmount(amount: number, currency: string): string {
  const config = CURRENCY_FORMATS[currency.toUpperCase()];

  if (config) {
    const decimalAmount = amount / Math.pow(10, config.decimals);
    const formatted = new Intl.NumberFormat(config.locale, {
      style: "decimal",
      minimumFractionDigits: config.decimals,
      maximumFractionDigits: config.decimals,
    }).format(decimalAmount);
    return `${config.symbol} ${formatted}`;
  }

  // Fallback for unknown currencies
  return `${currency} ${amount / 100}`;
}

/**
 * Format an amount for payment API calls.
 * Most APIs expect a plain number in the smallest unit.
 *
 * @param amount - Decimal amount (e.g., 99.99)
 * @param currency - ISO 4217 currency code
 * @returns Integer amount in smallest unit
 */
export function toPaymentApiAmount(
  amount: number,
  currency: string
): number {
  const config = CURRENCY_FORMATS[currency.toUpperCase()];
  const decimals = config?.decimals ?? 2;
  return Math.round(amount * Math.pow(10, decimals));
}

// =============================================================================
// TAX & DISCOUNTS
// =============================================================================

/**
 * Calculate amount after applying a percentage discount.
 *
 * @param amount - Original amount (cents)
 * @param discountPercent - Discount percentage (e.g., 10 for 10%)
 * @returns Discounted amount (cents)
 */
export function applyDiscount(amount: number, discountPercent: number): number {
  if (discountPercent < 0 || discountPercent > 100) {
    throw new Error("discountPercent must be between 0 and 100");
  }
  const multiplier = 1 - discountPercent / 100;
  return Math.round(amount * multiplier);
}

/**
 * Calculate amount after adding tax.
 *
 * @param amount - Original amount (cents)
 * @param taxPercent - Tax percentage (e.g., 11 for 11% VAT)
 * @returns Amount with tax (cents)
 */
export function addTax(amount: number, taxPercent: number): number {
  if (taxPercent < 0) {
    throw new Error("taxPercent must be non-negative");
  }
  const multiplier = 1 + taxPercent / 100;
  return Math.round(amount * multiplier);
}

/**
 * Split a total amount into subtotal and tax.
 *
 * @param totalAmount - Total amount including tax (cents)
 * @param taxPercent - Tax percentage
 * @returns Object with subtotal and taxAmount
 */
export function splitTax(
  totalAmount: number,
  taxPercent: number
): { subtotal: number; taxAmount: number } {
  if (taxPercent < 0) {
    throw new Error("taxPercent must be non-negative");
  }
  const divisor = 1 + taxPercent / 100;
  const subtotal = Math.round(totalAmount / divisor);
  const taxAmount = totalAmount - subtotal;
  return { subtotal, taxAmount };
}
