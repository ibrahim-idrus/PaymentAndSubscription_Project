/// <reference types="@cloudflare/workers-types" />
import { Hono } from "hono";
import { createDb } from "@payflow/db";
import {
  getOrderByXenditInvoiceId,
  updateOrderStatus,
  insertWebhookEvent,
  insertAuditLog,
  getCustomerInvoiceByXenditId,
  updateCustomerInvoiceStatus,
  getSubscriptionByXenditRecurringPlanId,
  updateSubscription,
  getPlanById,
} from "@payflow/db";
import { verifyXenditWebhook } from "@payflow/utils";

type Env = {
  Bindings: {
    // Connection string Neon/Postgres
    DATABASE_URL: string;
    // Token validasi webhook dari Xendit (dibandingkan dengan header x-callback-token)
    XENDIT_WEBHOOK_TOKEN: string;
    // Side effects setelah pembayaran sukses
    NOTIFICATION_QUEUE: Queue;
    SUBSCRIPTION_QUEUE: Queue;
  };
};

// Bentuk payload webhook invoice dari Xendit
type XenditBody = {
  id: string;
  status: "PAID" | "EXPIRED" | "FAILED" | string;
  external_id: string;
  amount?: number;
  paid_at?: string;
  payer_email?: string;
  [key: string]: unknown;
};

// Bentuk payload webhook recurring payment dari Xendit
// Dikirim saat ada siklus pembayaran recurring (berhasil/gagal/terlewat)
type XenditRecurringBody = {
  id: string;                  // Cycle payment ID (unik per siklus)
  recurring_plan_id: string;   // ID recurring plan (recp_xxx) → map ke subscriptions.xenditRecurringPlanId
  status: "SUCCEEDED" | "FAILED" | "MISSED" | string;
  amount?: number;
  currency?: string;
  [key: string]: unknown;
};

// Status terminal: kalau order sudah final, jangan diubah lagi
const FINAL_STATUSES = ["paid", "failed", "expired"] as const;

function mapEventType(
  status: string
): "invoice.paid" | "invoice.expired" | "invoice.payment_failed" {
  if (status === "PAID") return "invoice.paid";
  if (status === "EXPIRED") return "invoice.expired";
  return "invoice.payment_failed";
}

function mapOrderStatus(status: string): "paid" | "expired" | "failed" {
  if (status === "PAID") return "paid";
  if (status === "EXPIRED") return "expired";
  return "failed";
}

// Route handler khusus webhook HTTP dari Xendit
const app = new Hono<Env>();

app.post("/webhook/xendit", async (c) => {
  // Step 1 — Verify token (wajib supaya tidak bisa di-spam orang lain)
  const token = c.req.header("x-callback-token") ?? "";
  if (!verifyXenditWebhook(token, c.env.XENDIT_WEBHOOK_TOKEN)) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  // Step 2 — Parse body (bisa berupa invoice event atau recurring payment event)
  const body = await c.req.json<XenditBody & Partial<XenditRecurringBody>>();
  console.log("[statusHandler] Received event:", body.id, body.status);

  const db = createDb(c.env.DATABASE_URL);

  // ── Recurring Payment Webhook ────────────────────────────────────────────
  // Dibedakan dari invoice webhook dengan keberadaan field `recurring_plan_id`.
  if (body.recurring_plan_id) {
    const rb = body as XenditRecurringBody;

    const eventType =
      rb.status === "SUCCEEDED"
        ? "recurring_payment.made"
        : rb.status === "MISSED"
        ? "recurring_payment.missed"
        : "recurring_payment.failed";

    // Deduplication — gunakan cycle payment id sebagai primary key
    try {
      await insertWebhookEvent(db, { id: rb.id, type: eventType, payload: rb });
    } catch {
      console.log("[statusHandler] Duplicate recurring event skipped:", rb.id);
      return c.json({ ok: true });
    }

    // Cari subscription berdasarkan xenditRecurringPlanId
    const sub = await getSubscriptionByXenditRecurringPlanId(db, rb.recurring_plan_id);
    if (!sub) {
      console.error("[statusHandler] No subscription for recurring plan:", rb.recurring_plan_id);
      return c.json({ ok: true });
    }

    if (rb.status === "SUCCEEDED") {
      // Hitung periode baru berdasarkan billing cycle plan
      const now = new Date();
      const plan = await getPlanById(db, sub.planId);
      const periodEnd = new Date(now);
      if (plan?.billingCycle === "monthly") {
        periodEnd.setMonth(periodEnd.getMonth() + 1);
      } else if (plan?.billingCycle === "biweekly") {
        periodEnd.setDate(periodEnd.getDate() + 14);
      } else {
        periodEnd.setFullYear(periodEnd.getFullYear() + 1);
      }

      await updateSubscription(db, sub.id, {
        status: "active",
        currentPeriodStart: now.toISOString(),
        currentPeriodEnd: periodEnd.toISOString(),
        renewsAt: periodEnd.toISOString(),
      });

      await insertAuditLog(db, {
        entityType: "subscription",
        entityId: sub.id,
        action: "renewed",
        oldStatus: sub.status,
        newStatus: "active",
        source: "webhook",
        webhookEventId: rb.id,
      });

      await c.env.NOTIFICATION_QUEUE.send({
        type: "email_subscription_activated",
        subscriptionId: sub.id,
        userId: sub.userId,
      });
    } else {
      // FAILED atau MISSED → tandai past_due
      await updateSubscription(db, sub.id, { status: "past_due" });
      await insertAuditLog(db, {
        entityType: "subscription",
        entityId: sub.id,
        action: "status_changed",
        oldStatus: sub.status,
        newStatus: "past_due",
        source: "webhook",
        webhookEventId: rb.id,
      });
    }

    console.log(`[statusHandler] Recurring plan ${rb.recurring_plan_id} → ${rb.status}`);
    return c.json({ ok: true });
  }

  // ── Invoice Webhook (flow lama) ──────────────────────────────────────────
  // Step 3 — Deduplication / idempotency:
  // Xendit bisa mengirim event yang sama lebih dari sekali, jadi kita simpan event id ke tabel webhook_events.
  try {
    await insertWebhookEvent(db, {
      id: body.id,
      type: mapEventType(body.status),
      xenditInvoiceId: body.id,
      payload: body,
    });
  } catch {
    // Unique constraint violation → already processed → idempotent response
    console.log("[statusHandler] Duplicate event skipped:", body.id);
    return c.json({ ok: true });
  }

  // Step 4 — Find order (flow subscription/one-time payment):
  // Setelah payment-worker membuat invoice, ia menyimpan invoice.id ke orders.xenditInvoiceId.
  const order = await getOrderByXenditInvoiceId(db, body.id);

  if (order) {
    // Step 5 — Safety: skip jika sudah status final
    if ((FINAL_STATUSES as readonly string[]).includes(order.status)) {
      console.log("[statusHandler] Order already final, skipping:", order.id, order.status);
      return c.json({ ok: true });
    }

    // Step 6 — Update orders.status
    const newStatus = mapOrderStatus(body.status);
    await updateOrderStatus(db, order.id, newStatus, body.paid_at);

    // Step 7 — Audit log
    await insertAuditLog(db, {
      entityType: "order",
      entityId: order.id,
      action: "status_changed",
      oldStatus: order.status,
      newStatus,
      source: "webhook",
      webhookEventId: body.id,
    });

    // Step 8 — Side effects jika paid
    if (newStatus === "paid") {
      await c.env.NOTIFICATION_QUEUE.send({
        type: "email_payment_success",
        orderId: order.id,
        userId: order.userId,
      });

      // Step 9 — Kalau order terkait subscription, trigger aktivasi subscription
      if (order.subscriptionId) {
        await c.env.SUBSCRIPTION_QUEUE.send({
          type: "activate",
          subscriptionId: order.subscriptionId,
          userId: order.userId,
        });
      }
    }

    console.log(`[statusHandler] Order ${order.id} → ${newStatus}`);
    return c.json({ ok: true });
  }

  // Step 4b — Fallback: cek customer_invoices (flow invoice manual admin)
  const customerInvoice = await getCustomerInvoiceByXenditId(db, body.id);
  if (!customerInvoice) {
    console.error("[statusHandler] No order or customer invoice found for xendit invoice:", body.id);
    return c.json({ error: "Invoice not found" }, 404);
  }

  // Skip jika sudah final
  if ((FINAL_STATUSES as readonly string[]).includes(customerInvoice.status)) {
    console.log("[statusHandler] Customer invoice already final, skipping:", customerInvoice.id, customerInvoice.status);
    return c.json({ ok: true });
  }

  const newStatus = mapOrderStatus(body.status);
  await updateCustomerInvoiceStatus(db, customerInvoice.id, newStatus, body.paid_at);

  await insertAuditLog(db, {
    entityType: "order",
    entityId: customerInvoice.id,
    action: "status_changed",
    oldStatus: customerInvoice.status,
    newStatus,
    source: "webhook",
    webhookEventId: body.id,
  });

  console.log(`[statusHandler] CustomerInvoice ${customerInvoice.id} → ${newStatus}`);
  return c.json({ ok: true });
});

// Export Hono app untuk di-mount oleh `apps/webhook-worker/src/index.ts`
export default app;
