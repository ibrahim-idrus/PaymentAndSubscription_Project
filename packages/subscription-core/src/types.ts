/**
 * types.ts — Core Domain Types for Subscription Management
 *
 * These are pure TypeScript interfaces with zero dependency on:
 * - Drizzle ORM
 * - Cloudflare Workers
 * - Xendit or any payment gateway
 * - Any database
 *
 * They mirror the database schema conceptually but are framework-agnostic.
 * Use them to type your business logic regardless of infrastructure.
 */

// =============================================================================
// VALUE TYPES — Simple enums that drive business rules
// =============================================================================

/** Billing cycle for a subscription plan */
export type BillingCycle = "monthly" | "yearly" | "biweekly";

/** Status of a subscription throughout its lifecycle */
export type SubscriptionStatus =
  | "trialing"      // User is in free trial period
  | "active"        // Paid and currently valid
  | "past_due"      // Payment failed, grace period may apply
  | "cancelled"     // User or system cancelled
  | "suspended"     // Temporarily disabled (e.g., admin action)
  | "expired";      // Trial ended without payment, or final cancellation

/** Status of a payment/order */
export type OrderStatus =
  | "pending"       // Awaiting payment
  | "paid"          // Successfully paid
  | "failed"        // Payment attempt failed
  | "expired"       // Invoice/payment window expired
  | "refunded";     // Money was returned

/** Type of audit action recorded */
export type AuditAction =
  | "created"
  | "updated"
  | "status_changed"
  | "deleted"
  | "renewed"
  | "cancelled";

/** Types of entities that can be audited */
export type EntityType = "order" | "subscription" | "user" | "webhook_event";

/** Webhook event types from a payment gateway */
export type WebhookEventType =
  | "invoice.paid"
  | "invoice.expired"
  | "invoice.payment_failed"
  | "recurring_payment.made"
  | "recurring_payment.missed"
  | "recurring_payment.failed";

/** Customer type for B2B/B2C distinction */
export type CustomerType = "INDIVIDUAL" | "BUSINESS";

// =============================================================================
// ENTITY TYPES — Domain objects
// =============================================================================

/** A subscription plan that users can subscribe to */
export interface Plan {
  id: string;
  name: string;
  description?: string | null;
  price: number;              // In smallest currency unit (e.g., cents)
  currency: string;             // ISO 4217, e.g. "IDR", "USD"
  billingCycle: BillingCycle;
  trialDays: number;          // 0 = no trial
  isActive: boolean;
  metadata?: Record<string, unknown> | null;
  createdAt: string;            // ISO 8601 timestamp
  updatedAt: string;
}

/** A user/customer in the system */
export interface User {
  id: string;
  email: string;
  fullName?: string | null;
  planId?: string | null;
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt?: string | null;  // ISO 8601
  xenditCustomerId?: string | null;  // Can be renamed for generic use
  preferredCurrency: string;
  isActive: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A subscription record — the core entity of this system */
export interface Subscription {
  id: string;
  userId: string;
  planId: string;
  status: SubscriptionStatus;
  currentPeriodStart: string;   // ISO 8601
  currentPeriodEnd: string;     // ISO 8601
  trialStart?: string | null;
  trialEnd?: string | null;
  renewsAt?: string | null;
  cancelledAt?: string | null;
  cancelAtPeriodEnd: boolean;
  gracePeriodEndsAt?: string | null;
  previousPlanId?: string | null;
  xenditRecurringPlanId?: string | null; // Generic: "providerRecurringPlanId"
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

/** A payment order/invoice */
export interface Order {
  id: string;
  userId: string;
  subscriptionId?: string | null;
  xenditInvoiceId?: string | null;      // Generic: "providerInvoiceId"
  xenditPaymentId?: string | null;      // Generic: "providerPaymentId"
  idempotencyKey: string;
  amount: number;
  currency: string;
  status: OrderStatus;
  paymentMethod?: string | null;
  paymentChannel?: string | null;
  paymentUrl?: string | null;
  invoiceUrl?: string | null;
  expiresAt?: string | null;
  paidAt?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

/** A customer record (for admin-created invoices) */
export interface Customer {
  id: string;
  name: string;
  companyName?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  phoneCountryCode: string;
  type: CustomerType;
  xenditCustomerId?: string | null;
  invoiceCount: number;
  createdAt: string;
  updatedAt: string;
}

/** An admin-created invoice for a customer */
export interface CustomerInvoice {
  id: string;
  customerId: string;
  referenceId: string;
  xenditInvoiceId?: string | null;
  invoiceUrl?: string | null;
  amount: number;
  currency: string;
  status: OrderStatus;
  description?: string | null;
  expiresAt?: string | null;
  paidAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A receipt for a paid order */
export interface Receipt {
  id: string;
  orderId: string;
  r2Bucket: string;
  r2Key: string;
  signedUrl?: string | null;
  signedUrlExpiresAt?: string | null;
  fileSizeBytes?: number | null;
  generatedAt: string;
  lastUrlRefreshedAt?: string | null;
}

/** Record of a webhook event received from payment gateway */
export interface WebhookEvent {
  id: string;
  type: WebhookEventType;
  xenditInvoiceId?: string | null;
  payload: Record<string, unknown>;
  processedAt: string;
  processingError?: string | null;
  retryCount: number;
  workerInstance?: string | null;
}

/** Audit log entry for tracking changes */
export interface AuditLog {
  id: string;
  entityType: EntityType;
  entityId: string;
  action: AuditAction;
  oldStatus?: string | null;
  newStatus?: string | null;
  oldData?: Record<string, unknown> | null;
  newData?: Record<string, unknown> | null;
  source?: string | null;
  actorId?: string | null;
  webhookEventId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
}

/** API key for programmatic access */
export interface ApiKey {
  id: string;
  name: string;
  keyHash: string;          // SHA-256 hash
  keyPrefix: string;        // e.g. "sk_live_"
  isActive: boolean;
  expiresAt?: string | null;
  lastUsedAt?: string | null;
  createdBy?: string | null;
  createdAt: string;
}

// =============================================================================
// VIEW TYPES — Read-only summaries
// =============================================================================

/** Active subscription with user and plan details */
export interface ActiveSubscriptionView {
  subscriptionId: string;
  userId: string;
  email: string;
  fullName?: string | null;
  planName: string;
  price: number;
  currency: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  renewsAt?: string | null;
  trialEnd?: string | null;
  cancelAtPeriodEnd: boolean;
  gracePeriodEndsAt?: string | null;
}

/** Subscription due for renewal within next 24 hours */
export interface RenewalsDueView {
  subscriptionId: string;
  userId: string;
  email: string;
  price: number;
  currency: string;
  billingCycle: BillingCycle;
  renewsAt: string;
}

/** Payment summary per user */
export interface UserPaymentSummaryView {
  userId: string;
  email: string;
  totalOrders: number;
  totalPaid: number;
  lastPaymentAt?: string | null;
  failedPayments: number;
}

// =============================================================================
// JOB TYPES — Messages passed between workers
// =============================================================================

export type PaymentJob =
  | { type: "process-payment"; orderId: string }
  | { type: "refund"; orderId: string; reason: string };

export type SubscriptionJob =
  | { type: "activate"; subscriptionId: string; userId: string }
  | { type: "cancel"; subscriptionId: string; reason?: string }
  | { type: "renew"; subscriptionId: string };

export type NotificationJob = {
  type:
    | "payment-success"
    | "payment-failed"
    | "subscription-activated"
    | "subscription-cancelled"
    | "renewal-reminder";
  email: string;
  userId: string;
  metadata?: Record<string, unknown>;
};

// =============================================================================
// CONFIG / OPTIONS TYPES
// =============================================================================

/** Options for calculating a billing period */
export interface BillingPeriodOptions {
  billingCycle: BillingCycle;
  startDate: Date;
}

/** Result of a billing period calculation */
export interface BillingPeriod {
  start: Date;
  end: Date;
  durationDays: number;
}

/** Options for proration calculation */
export interface ProrationOptions {
  planPrice: number;
  billingCycle: BillingCycle;
  daysUsed: number;
  daysInPeriod: number;
  currency: string;
}
