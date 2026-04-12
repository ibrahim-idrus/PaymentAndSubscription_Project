/**
 * xendit.ts — Typed Xendit API Client
 *
 * WHY THIS FILE EXISTS:
 * Xendit is the payment gateway we use to create invoices, process payments,
 * and manage recurring billing. Instead of writing raw fetch() calls scattered
 * across every worker, we centralize all Xendit API logic here.
 *
 * This gives us:
 * - One place to update if Xendit's API changes
 * - TypeScript types for all requests/responses
 * - Consistent error handling across all workers
 * - Easy to extend with new Xendit endpoints later
 *
 * HOW XENDIT AUTH WORKS:
 * Xendit uses HTTP Basic Auth where:
 * - Username = your API key (e.g. "xnd_production_abc123...")
 * - Password = empty string ""
 * So the header looks like: Authorization: Basic base64("xnd_abc123:")
 *
 * USED IN:
 * - payment-worker: createInvoice() when user initiates payment
 * - webhook-worker: reads webhook payloads shaped like XenditInvoice
 * - renewal-cron: createInvoice() for auto-renewal billing
 */

// ─── Types ────────────────────────────────────────────────────────────────────

/** Input shape for creating a new Xendit invoice */
export interface CreateInvoiceInput {
  /** Your internal order/invoice ID — must be unique per request */
  external_id: string;

  /** Amount in the smallest unit of the currency (e.g. IDR uses full integers: 99000 = Rp 99.000) */
  amount: number;

  /** Email of the person paying — Xendit will send them the invoice link */
  payer_email?: string;

  /** Human-readable description shown on the invoice page */
  description?: string;

  /** Currency code (default: "IDR"). Xendit supports IDR, PHP, USD, etc. */
  currency?: string;

  /** How many seconds before the invoice expires (default: 86400 = 24 hours) */
  invoice_duration?: number;

  /** URL to redirect to after successful payment */
  success_redirect_url?: string;

  /** URL to redirect to if user cancels or payment fails */
  failure_redirect_url?: string;
}

/** What Xendit returns after creating an invoice */
export interface XenditInvoice {
  id: string;                   // Xendit's internal invoice ID
  external_id: string;          // Your ID (mirrors what you sent)
  status: "PENDING" | "PAID" | "SETTLED" | "EXPIRED";
  amount: number;
  payer_email?: string;
  description?: string;
  currency: string;
  invoice_url: string;          // The payment page URL to redirect the user to
  expiry_date: string;          // ISO 8601 datetime
  created: string;
  updated: string;
}

/** Input shape for creating a Xendit customer (v2 API) */
export interface CreateCustomerInput {
  /** Your internal customer ID — must be unique */
  reference_id: string;
  /** INDIVIDUAL for perorangan, BUSINESS untuk bisnis */
  type: "INDIVIDUAL" | "BUSINESS";
  /** Detail individu — wajib jika type = INDIVIDUAL */
  individual_detail?: { given_names: string };
  /** Detail bisnis — wajib jika type = BUSINESS */
  business_detail?: { business_name: string };
  email?: string;
  /** Format E.164, contoh: +6281234567890 */
  mobile_number?: string;
}

/** Response shape from Xendit after creating/fetching a customer */
export interface XenditCustomer {
  id: string;
  reference_id: string;
  type: "INDIVIDUAL" | "BUSINESS";
  individual_detail?: { given_names: string };
  business_detail?: { business_name: string };
  email?: string;
  mobile_number?: string;
}

/** Xendit API error response shape */
interface XenditErrorResponse {
  error_code: string;
  message: string;
}

// ─── Base Client ──────────────────────────────────────────────────────────────

const XENDIT_BASE_URL = "https://api.xendit.co";

/**
 * Internal base function for all Xendit API calls.
 *
 * Handles:
 * - Authentication (Basic Auth with API key)
 * - JSON serialization/deserialization
 * - Error detection and structured error throwing
 *
 * All public functions in this file call this internally.
 *
 * @param apiKey   - Xendit API key (pass from env.XENDIT_API_KEY)
 * @param method   - HTTP method: "GET" | "POST" | "PATCH" | "DELETE"
 * @param path     - API path, e.g. "/v2/invoices"
 * @param body     - Optional request body (will be JSON-serialized)
 */
async function xenditRequest<T>(
  apiKey: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>
): Promise<T> {
  // Xendit Basic Auth: base64("apiKey:")
  // The colon is important — password is always empty
  const credentials = btoa(`${apiKey}:`);

  const response = await fetch(`${XENDIT_BASE_URL}${path}`, {
    method,
    headers: {
      "Authorization": `Basic ${credentials}`,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  // Parse response body regardless of status (errors also return JSON)
  let data: T | XenditErrorResponse;
  try {
    data = await response.json() as T | XenditErrorResponse;
  } catch {
    throw new XenditError(
      `Xendit returned a non-JSON response (HTTP ${response.status})`,
      "INVALID_RESPONSE",
      response.status
    );
  }

  if (!response.ok) {
    // Xendit returns { error_code, message } for all errors
    const err = data as XenditErrorResponse;
    throw new XenditError(
      err.message ?? "Unknown Xendit error",
      err.error_code ?? "UNKNOWN_ERROR",
      response.status
    );
  }

  return data as T;
}

/**
 * Structured error class for Xendit API failures.
 * Lets callers distinguish Xendit errors from other runtime errors.
 *
 * @example
 * try {
 *   await createInvoice(apiKey, data);
 * } catch (err) {
 *   if (err instanceof XenditError) {
 *     console.error("Xendit rejected:", err.errorCode, err.message);
 *   }
 * }
 */
export class XenditError extends Error {
  constructor(
    message: string,
    public readonly errorCode: string,
    public readonly httpStatus: number
  ) {
    super(message);
    this.name = "XenditError";
  }
}

// ─── Invoice API ──────────────────────────────────────────────────────────────

/**
 * Create a new Xendit invoice (payment request).
 *
 * This is the most common operation in the payment flow:
 * 1. User selects a plan → api-gateway calls this
 * 2. Xendit returns an invoice_url → user is redirected to pay
 * 3. After payment → Xendit sends a webhook → webhook-worker processes it
 *
 * @param apiKey - Your Xendit API key (from env.XENDIT_API_KEY)
 * @param data   - Invoice details (see CreateInvoiceInput)
 * @returns The created invoice, including the invoice_url for redirection
 *
 * @example
 * const invoice = await createInvoice(env.XENDIT_API_KEY, {
 *   external_id: generateIdempotencyKey("inv"),
 *   amount: 99000,
 *   payer_email: "alice@example.com",
 *   description: "PayFlow Basic Monthly Plan",
 *   currency: "IDR",
 * });
 *
 * // Redirect user to: invoice.invoice_url
 * // Store in DB: invoice.id as xendit_invoice_id
 */
export async function createInvoice(
  apiKey: string,
  data: CreateInvoiceInput
): Promise<XenditInvoice> {
  return xenditRequest<XenditInvoice>(apiKey, "POST", "/v2/invoices", {
    ...data,
    currency: data.currency ?? "IDR",
    invoice_duration: data.invoice_duration ?? 86400, // 24h default
  });
}

/**
 * Fetch an existing invoice by its Xendit invoice ID.
 * Useful for polling status or syncing after a webhook.
 *
 * @param apiKey    - Your Xendit API key
 * @param invoiceId - The Xendit invoice ID (starts with "inv_")
 */
export async function getInvoice(
  apiKey: string,
  invoiceId: string
): Promise<XenditInvoice> {
  return xenditRequest<XenditInvoice>(apiKey, "GET", `/v2/invoices/${invoiceId}`);
}

/**
 * Expire (cancel) an invoice that hasn't been paid yet.
 * Use this when an order is cancelled or times out on your side.
 *
 * @param apiKey    - Your Xendit API key
 * @param invoiceId - The Xendit invoice ID to expire
 */
export async function expireInvoice(
  apiKey: string,
  invoiceId: string
): Promise<XenditInvoice> {
  return xenditRequest<XenditInvoice>(
    apiKey, "POST", `/invoices/${invoiceId}/expire!`
  );
}

// ─── Customer API ─────────────────────────────────────────────────────────────

/**
 * Create a Xendit customer record.
 * Useful for recurring payments — link a customer to their payment methods.
 *
 * @param apiKey - Your Xendit API key
 * @param data   - Customer details (reference_id = your user's ID)
 */
export async function createCustomer(
  apiKey: string,
  data: CreateCustomerInput
): Promise<XenditCustomer> {
  return xenditRequest<XenditCustomer>(apiKey, "POST", "/customers", data, {
    "api-version": "2020-10-31",
  });
}

// ─── Recurring Payments API ───────────────────────────────────────────────────

/** Input shape for creating a Xendit Recurring Payment Plan (v2) */
export interface CreateRecurringPlanInput {
  /** Your internal subscription ID — used to correlate webhooks back to your DB */
  reference_id: string;
  /** Xendit customer ID (cust_xxx) — required for recurring billing */
  customer_id?: string;
  recurring_action: "PAYMENT";
  currency: string;
  amount: number;
  /** Billing schedule — interval MONTH or YEAR */
  schedule: {
    reference_id: string;
    interval: "DAY" | "WEEK" | "MONTH" | "YEAR";
    interval_count: number;
    /** ISO 8601 date for first billing anchor (defaults to creation date) */
    anchor_date?: string;
  };
  /**
   * "FULL_AMOUNT" → Xendit immediately creates the first invoice upon plan creation.
   * User is redirected to pay via the `actions[0].url` in the response.
   */
  immediate_action_type?: "FULL_AMOUNT";
  /** Empty array = all available payment methods */
  payment_methods?: unknown[];
  /** "RESUME" = keep trying on failure; "STOP" = deactivate plan after failure */
  failed_cycle_action?: "RESUME" | "STOP";
  description?: string;
  metadata?: Record<string, unknown>;
}

/** Response shape from Xendit after creating/fetching a recurring plan */
export interface XenditRecurringPlan {
  /** Xendit's recurring plan ID — starts with "recp_" */
  id: string;
  reference_id: string;
  customer_id?: string;
  recurring_action: string;
  currency: string;
  amount: number;
  status: "ACTIVE" | "INACTIVE" | "PAUSED";
  /**
   * Actions array — when immediate_action_type is set, actions[0].url is
   * the checkout URL to redirect the user to for the first payment.
   */
  actions?: Array<{
    action: string;
    url: string;
    url_type: string;
    method: string;
  }>;
}

/**
 * Create a Xendit Recurring Payment Plan.
 * This replaces the single-invoice flow for paid subscriptions.
 *
 * Flow:
 * 1. Call createRecurringPlan with immediate_action_type "FULL_AMOUNT"
 * 2. Xendit creates the first invoice immediately and returns a checkout URL
 * 3. Redirect user to actions[0].url to pay
 * 4. Xendit sends recurring_payment.made webhook on success
 * 5. Subsequent billing happens automatically per the schedule
 *
 * @param apiKey - Your Xendit API key
 * @param data   - Recurring plan details
 */
export async function createRecurringPlan(
  apiKey: string,
  data: CreateRecurringPlanInput
): Promise<XenditRecurringPlan> {
  return xenditRequest<XenditRecurringPlan>(apiKey, "POST", "/recurring/plans", data);
}

/**
 * Deactivate (cancel) a Xendit Recurring Plan.
 * Call this when a user cancels their subscription — stops future charges.
 *
 * @param apiKey  - Your Xendit API key
 * @param planId  - Xendit recurring plan ID (starts with "recp_")
 */
export async function cancelRecurringPlan(
  apiKey: string,
  planId: string
): Promise<XenditRecurringPlan> {
  return xenditRequest<XenditRecurringPlan>(
    apiKey, "POST", `/recurring/plans/${planId}/deactivate`
  );
}
