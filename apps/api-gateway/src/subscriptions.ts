/// <reference types="@cloudflare/workers-types" />
import { Hono } from "hono";
import { eq, and, ilike } from "drizzle-orm";
import {
  createDb,
  users,
  orders,
  subscriptions,
  customers,
  getPlanById,
  createSubscription,
  getActiveSubscriptionByUserId,
  getSubscriptionById,
  updateSubscription,
  getOrdersByUserId,
  insertAuditLog,
} from "@payflow/db";
import {
  generateIdempotencyKey,
  createCustomer,
  createRecurringPlan,
  cancelRecurringPlan,
  XenditError,
} from "@payflow/utils";

type Env = {
  Bindings: {
    DATABASE_URL: string;
    XENDIT_SECRET_KEY: string;
    // Masih dipakai oleh POST /subscriptions (flow lama) dan upgrade
    PAYMENT_QUEUE: Queue;
    // URL frontend (misal: https://your-app.pages.dev atau http://localhost:5173)
    FRONTEND_URL: string;
  };
};

// Route untuk lifecycle subscription:
// - subscribe (trial atau paid)
// - fetch status subscription + billing history
// - upgrade/downgrade/cancel
const app = new Hono<Env>();

// ─── GET /subscriptions/by-email?email=xxx ───────────────────────────────────
// Lookup subscription aktif berdasarkan email pelanggan (untuk customer-facing page)

app.get("/subscriptions/by-email", async (c) => {
  const email = c.req.query("email")?.trim().toLowerCase();
  if (!email) {
    return c.json({ error: { code: "INVALID_INPUT", message: "email is required" } }, 400);
  }
  try {
    const db = createDb(c.env.DATABASE_URL);
    const user = await db.query.users.findFirst({ where: eq(users.email, email) });
    if (!user) return c.json({ data: null });

    const subscription = await getActiveSubscriptionByUserId(db, user.id);
    if (!subscription) return c.json({ data: null });

    const plan = await getPlanById(db, subscription.planId);
    return c.json({ data: { subscription, plan } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return c.json({ error: { code: "INTERNAL_ERROR", message } }, 500);
  }
});

// ─── GET /subscriptions/user/:userId ─────────────────────────────────────────

app.get("/subscriptions/user/:userId", async (c) => {
  const userId = c.req.param("userId");
  try {
    const db = createDb(c.env.DATABASE_URL);
    // Ambil subscription aktif user (active/trialing/past_due)
    const subscription = await getActiveSubscriptionByUserId(db, userId);
    if (!subscription) {
      return c.json({ data: null, billingHistory: [] });
    }
    // Ambil plan untuk kebutuhan UI
    const plan = await getPlanById(db, subscription.planId);
    // Ambil order terakhir sebagai billing history
    const billingHistory = await getOrdersByUserId(db, userId, 10);
    return c.json({ data: { subscription, plan }, billingHistory });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return c.json({ error: { code: "INTERNAL_ERROR", message } }, 500);
  }
});

// ─── POST /subscriptions — Subscribe to a plan ────────────────────────────────

app.post("/subscriptions", async (c) => {
  try {
    // Frontend mengirim userId + planId (lihat `apps/web/src/pages/PlansPage.tsx`)
    const body = await c.req.json<{ userId: string; planId: string }>();

    if (!body.userId || !body.planId) {
      return c.json(
        { error: { code: "INVALID_INPUT", message: "userId and planId are required" } },
        400
      );
    }

    const db = createDb(c.env.DATABASE_URL);

    // Validasi: user harus ada
    const user = await db.query.users.findFirst({ where: eq(users.id, body.userId) });
    if (!user) {
      return c.json({ error: { code: "NOT_FOUND", message: "User not found" } }, 404);
    }

    // Validasi: plan harus ada
    const plan = await getPlanById(db, body.planId);
    if (!plan) {
      return c.json({ error: { code: "NOT_FOUND", message: "Plan not found" } }, 404);
    }

    // Cegah double-subscribe jika masih ada subscription aktif
    const existing = await getActiveSubscriptionByUserId(db, body.userId);
    if (existing) {
      return c.json(
        { error: { code: "CONFLICT", message: "User already has an active subscription" } },
        409
      );
    }

    const now = new Date();

    // Trial flow: tidak perlu pembayaran (langsung trialing sampai trialEnd)
    if (plan.trialDays > 0) {
      const trialEnd = new Date(now);
      trialEnd.setDate(trialEnd.getDate() + plan.trialDays);

      const sub = await createSubscription(db, {
        userId: body.userId,
        planId: body.planId,
        status: "trialing",
        currentPeriodStart: now.toISOString(),
        currentPeriodEnd: trialEnd.toISOString(),
        trialStart: now.toISOString(),
        trialEnd: trialEnd.toISOString(),
        renewsAt: trialEnd.toISOString(),
      });

      await insertAuditLog(db, {
        entityType: "subscription",
        entityId: sub.id,
        action: "created",
        oldStatus: "",
        newStatus: "trialing",
        source: "api",
      });

      return c.json({ data: { subscription: sub, orderId: null } }, 201);
    }

    // Paid flow:
    // - buat subscription status "past_due" (belum aktif sampai payment confirmed via webhook)
    // - buat order dengan subscriptionId
    // - enqueue job pembayaran agar payment-worker membuat invoice Xendit
    const periodEnd = new Date(now);
    if (plan.billingCycle === "monthly") {
      periodEnd.setMonth(periodEnd.getMonth() + 1);
    } else {
      periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    }

    const sub = await createSubscription(db, {
      userId: body.userId,
      planId: body.planId,
      status: "past_due",
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: periodEnd.toISOString(),
      renewsAt: periodEnd.toISOString(),
    });

    const idempotencyKey = generateIdempotencyKey("sub-order");
    const [order] = await db
      .insert(orders)
      .values({
        userId: body.userId,
        // Link order -> subscription; dipakai webhook-worker untuk trigger activation saat paid
        subscriptionId: sub.id,
        idempotencyKey,
        amount: String(plan.price),
        currency: plan.currency,
        status: "pending",
        description: `${plan.name} – ${plan.billingCycle} subscription`,
      })
      .returning({ id: orders.id });

    // Proses invoice dilakukan async oleh payment-worker
    await c.env.PAYMENT_QUEUE.send({ type: "process-payment", orderId: order.id });

    await insertAuditLog(db, {
      entityType: "subscription",
      entityId: sub.id,
      action: "created",
      oldStatus: "",
      newStatus: "past_due",
      source: "api",
    });

    return c.json({ data: { subscription: sub, orderId: order.id } }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return c.json({ error: { code: "INTERNAL_ERROR", message } }, 500);
  }
});

// ─── POST /subscriptions/:id/upgrade ─────────────────────────────────────────

app.post("/subscriptions/:id/upgrade", async (c) => {
  const id = c.req.param("id");
  try {
    const { newPlanId } = await c.req.json<{ newPlanId: string }>();
    if (!newPlanId) {
      return c.json({ error: { code: "INVALID_INPUT", message: "newPlanId is required" } }, 400);
    }

    const db = createDb(c.env.DATABASE_URL);

    const sub = await getSubscriptionById(db, id);
    if (!sub) {
      return c.json({ error: { code: "NOT_FOUND", message: "Subscription not found" } }, 404);
    }

    if (!["active", "trialing", "past_due"].includes(sub.status)) {
      return c.json(
        { error: { code: "INVALID_STATE", message: "Subscription cannot be upgraded in its current state" } },
        400
      );
    }

    const newPlan = await getPlanById(db, newPlanId);
    if (!newPlan) {
      return c.json({ error: { code: "NOT_FOUND", message: "Plan not found" } }, 404);
    }

    // Upgrade langsung: reset period dari hari ini, dan buat order baru untuk pembayaran upgrade
    const now = new Date();
    const periodEnd = new Date(now);
    if (newPlan.billingCycle === "monthly") {
      periodEnd.setMonth(periodEnd.getMonth() + 1);
    } else {
      periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    }

    await updateSubscription(db, id, {
      planId: newPlanId,
      previousPlanId: sub.planId,
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: periodEnd.toISOString(),
      renewsAt: periodEnd.toISOString(),
      cancelAtPeriodEnd: false,
    });

    const idempotencyKey = generateIdempotencyKey("upgrade-order");
    const [order] = await db
      .insert(orders)
      .values({
        userId: sub.userId,
        subscriptionId: sub.id,
        idempotencyKey,
        amount: String(newPlan.price),
        currency: newPlan.currency,
        status: "pending",
        description: `Upgrade to ${newPlan.name} – ${newPlan.billingCycle}`,
      })
      .returning({ id: orders.id });

    // Invoice dibuat async lewat payment-worker
    await c.env.PAYMENT_QUEUE.send({ type: "process-payment", orderId: order.id });

    await insertAuditLog(db, {
      entityType: "subscription",
      entityId: id,
      action: "updated",
      oldStatus: sub.planId,
      newStatus: newPlanId,
      source: "api",
    });

    return c.json({ data: { subscriptionId: id, orderId: order.id } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return c.json({ error: { code: "INTERNAL_ERROR", message } }, 500);
  }
});

// ─── POST /subscriptions/:id/downgrade ───────────────────────────────────────

app.post("/subscriptions/:id/downgrade", async (c) => {
  const id = c.req.param("id");
  try {
    const { newPlanId } = await c.req.json<{ newPlanId: string }>();
    if (!newPlanId) {
      return c.json({ error: { code: "INVALID_INPUT", message: "newPlanId is required" } }, 400);
    }

    const db = createDb(c.env.DATABASE_URL);

    const sub = await getSubscriptionById(db, id);
    if (!sub) {
      return c.json({ error: { code: "NOT_FOUND", message: "Subscription not found" } }, 404);
    }

    const newPlan = await getPlanById(db, newPlanId);
    if (!newPlan) {
      return c.json({ error: { code: "NOT_FOUND", message: "Plan not found" } }, 404);
    }

    // Downgrade berlaku di akhir periode (tidak membuat order baru).
    // Kita simpan plan target di metadata agar bisa dieksekusi oleh renewal-cron/worker nanti.
    const existingMeta = (sub.metadata as Record<string, unknown>) ?? {};
    await updateSubscription(db, id, {
      cancelAtPeriodEnd: true,
      metadata: { ...existingMeta, pending_downgrade_plan_id: newPlanId },
    });

    await insertAuditLog(db, {
      entityType: "subscription",
      entityId: id,
      action: "updated",
      oldStatus: sub.planId,
      newStatus: newPlanId,
      source: "api",
    });

    return c.json({ data: { subscriptionId: id, downgradesAt: sub.currentPeriodEnd } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return c.json({ error: { code: "INTERNAL_ERROR", message } }, 500);
  }
});

// ─── POST /subscriptions/subscribe-by-customer ───────────────────────────────
// Subscribe menggunakan nama + email pelanggan (bukan userId).
// Dipakai dari PlansPage: user input nama + email, backend validasi ke tabel customers,
// lalu cari/buat user di tabel users, kemudian proses subscription seperti biasa.

app.post("/subscriptions/subscribe-by-customer", async (c) => {
  try {
    const body = await c.req.json<{ name: string; email: string; planId: string }>();

    if (!body.name?.trim() || !body.email?.trim() || !body.planId) {
      return c.json(
        { error: { code: "INVALID_INPUT", message: "name, email, and planId are required" } },
        400
      );
    }

    const db = createDb(c.env.DATABASE_URL);
    const email = body.email.trim().toLowerCase();
    const name = body.name.trim();

    // 1. Validasi: customer harus ada di DB dengan nama + email yang cocok
    const [customer] = await db
      .select()
      .from(customers)
      .where(and(ilike(customers.name, name), ilike(customers.email, email)));

    if (!customer) {
      return c.json(
        { error: { code: "CUSTOMER_NOT_FOUND", message: "Pelanggan tidak ditemukan. Silakan daftar terlebih dahulu." } },
        404
      );
    }

    // 2. Cari user berdasarkan email; jika belum ada, buat otomatis dari data customer
    let user = await db.query.users.findFirst({ where: ilike(users.email, email) });

    if (!user) {
      const [newUser] = await db
        .insert(users)
        .values({ email: customer.email!, fullName: customer.name })
        .returning();
      user = newUser;
    }

    // 3. Validasi plan
    const plan = await getPlanById(db, body.planId);
    if (!plan) {
      return c.json({ error: { code: "NOT_FOUND", message: "Plan not found" } }, 404);
    }

    // 4. Cegah double-subscribe
    const existing = await getActiveSubscriptionByUserId(db, user.id);
    if (existing) {
      return c.json(
        { error: { code: "CONFLICT", message: "Pelanggan sudah memiliki subscription aktif." } },
        409
      );
    }

    const now = new Date();

    // ── Trial flow (DB only, tanpa Xendit) ───────────────────────────────────
    if (plan.trialDays > 0) {
      const trialEnd = new Date(now);
      trialEnd.setDate(trialEnd.getDate() + plan.trialDays);

      const sub = await createSubscription(db, {
        userId: user.id,
        planId: body.planId,
        status: "trialing",
        currentPeriodStart: now.toISOString(),
        currentPeriodEnd: trialEnd.toISOString(),
        trialStart: now.toISOString(),
        trialEnd: trialEnd.toISOString(),
        renewsAt: trialEnd.toISOString(),
      });

      await insertAuditLog(db, {
        entityType: "subscription",
        entityId: sub.id,
        action: "created",
        oldStatus: "",
        newStatus: "trialing",
        source: "api",
      });

      return c.json({ data: { subscription: sub, paymentUrl: null, planName: plan.name } }, 201);
    }

    // ── Paid flow: Xendit Recurring Payments ─────────────────────────────────
    // Step 1: pastikan customer punya xenditCustomerId.
    // Customer dibuat via /customers/new yang sudah daftarkan ke Xendit otomatis.
    // Jika belum (edge case), daftarkan sekarang.
    let xenditCustomerId = customer.xenditCustomerId;
    if (!xenditCustomerId) {
      const xenditCust = await createCustomer(c.env.XENDIT_SECRET_KEY, {
        reference_id: customer.id,
        type: customer.type,
        ...(customer.type === "INDIVIDUAL"
          ? { individual_detail: { given_names: customer.name } }
          : { business_detail: { business_name: customer.name } }),
        ...(customer.email ? { email: customer.email } : {}),
      });
      xenditCustomerId = xenditCust.id;
      await db
        .update(customers)
        .set({ xenditCustomerId, updatedAt: new Date().toISOString() })
        .where(eq(customers.id, customer.id));
    }

    // Step 2: buat subscription di DB dulu (status past_due) untuk dapat sub.id
    const periodEnd = new Date(now);
    if (plan.billingCycle === "monthly") {
      periodEnd.setMonth(periodEnd.getMonth() + 1);
    } else if (plan.billingCycle === "biweekly") {
      periodEnd.setDate(periodEnd.getDate() + 14);
    } else {
      periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    }

    const sub = await createSubscription(db, {
      userId: user.id,
      planId: body.planId,
      status: "past_due",
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: periodEnd.toISOString(),
      renewsAt: periodEnd.toISOString(),
    });

    // Step 3: buat Xendit Recurring Plan, gunakan sub.id sebagai reference_id
    let paymentUrl: string | null = null;
    try {
      const xenditInterval =
        plan.billingCycle === "monthly" ? { interval: "MONTH" as const, interval_count: 1 } :
        plan.billingCycle === "biweekly" ? { interval: "DAY" as const, interval_count: 14 } :
        { interval: "YEAR" as const, interval_count: 1 };

      const recurringPlan = await createRecurringPlan(c.env.XENDIT_SECRET_KEY, {
        reference_id: sub.id,
        customer_id: xenditCustomerId,
        recurring_action: "PAYMENT",
        currency: plan.currency,
        amount: Number(plan.price),
        schedule: {
          reference_id: `sched-${sub.id}`,
          ...xenditInterval,
          anchor_date: now.toISOString(),
        },
        payment_methods: [],
        failed_cycle_action: "RESUME",
        success_return_url: `${c.env.FRONTEND_URL}/my-subscription`,
        failure_return_url: `${c.env.FRONTEND_URL}/my-subscription`,
        description: `${plan.name} – ${plan.billingCycle} subscription`,
      });

      // URL pembayaran pertama ada di actions[0].url
      paymentUrl = recurringPlan.actions?.[0]?.url ?? null;

      // Step 4: simpan xenditRecurringPlanId + paymentUrl ke subscription
      // Status diset active karena plan Xendit berhasil dibuat dan eWallet akan segera di-link.
      // Status akan diupdate ulang oleh webhook saat cycle pertama SUCCEEDED/FAILED.
      await updateSubscription(db, sub.id, {
        xenditRecurringPlanId: recurringPlan.id,
        metadata: { payment_url: paymentUrl },
        status: "active",
      });
    } catch (xenditErr) {
      // Jika Xendit gagal, hapus subscription yg baru dibuat agar tidak orphan
      await db.delete(subscriptions).where(eq(subscriptions.id, sub.id));
      if (xenditErr instanceof XenditError) {
        return c.json(
          { error: { code: xenditErr.errorCode, message: xenditErr.message } },
          422
        );
      }
      throw xenditErr;
    }

    await insertAuditLog(db, {
      entityType: "subscription",
      entityId: sub.id,
      action: "created",
      oldStatus: "",
      newStatus: "past_due",
      source: "api",
    });

    return c.json({ data: { subscription: sub, paymentUrl, planName: plan.name } }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return c.json({ error: { code: "INTERNAL_ERROR", message } }, 500);
  }
});

// ─── POST /subscriptions/:id/cancel ──────────────────────────────────────────

app.post("/subscriptions/:id/cancel", async (c) => {
  const id = c.req.param("id");
  try {
    const db = createDb(c.env.DATABASE_URL);

    const sub = await getSubscriptionById(db, id);
    if (!sub) {
      return c.json({ error: { code: "NOT_FOUND", message: "Subscription not found" } }, 404);
    }

    if (sub.cancelAtPeriodEnd) {
      return c.json(
        { error: { code: "ALREADY_CANCELLED", message: "Subscription is already scheduled for cancellation" } },
        400
      );
    }

    // Jika subscription punya Xendit Recurring Plan, cancel di Xendit dulu
    // agar tidak ada tagihan otomatis di periode berikutnya.
    if (sub.xenditRecurringPlanId) {
      try {
        await cancelRecurringPlan(c.env.XENDIT_SECRET_KEY, sub.xenditRecurringPlanId);
      } catch (xenditErr) {
        // Log error tapi tetap lanjut cancel di DB — jangan block user karena Xendit error
        console.error("[subscriptions] Xendit cancel recurring plan error:", xenditErr);
      }
    }

    // past_due = pembayaran belum pernah berhasil → langsung cancel, tidak ada grace period
    // active/trialing = sudah bayar → beri akses hingga akhir periode (cancelAtPeriodEnd)
    const isPastDue = sub.status === "past_due";
    await updateSubscription(db, id, isPastDue
      ? { status: "cancelled", cancelledAt: new Date().toISOString() }
      : { cancelAtPeriodEnd: true, cancelledAt: new Date().toISOString() }
    );

    await insertAuditLog(db, {
      entityType: "subscription",
      entityId: id,
      action: "cancelled",
      oldStatus: sub.status,
      newStatus: "cancelled",
      source: "api",
    });

    return c.json({ data: {
      subscriptionId: id,
      accessUntil: isPastDue ? null : sub.currentPeriodEnd,
    } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return c.json({ error: { code: "INTERNAL_ERROR", message } }, 500);
  }
});

export default app;
