/// <reference types="@cloudflare/workers-types" />
import { createDb, subscriptions } from "@payflow/db";
import { and, eq, inArray, lt } from "drizzle-orm";

export interface Env {
  DATABASE_URL: string;
  SUBSCRIPTION_QUEUE: Queue;
  PAYMENT_QUEUE: Queue;
  NOTIFICATION_QUEUE: Queue;
}

export default {
  async fetch(_req: Request): Promise<Response> {
    return new Response("renewal-cron: trigger via /cdn-cgi/handler/scheduled", { status: 200 });
  },

  async scheduled(_event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    console.log("[renewal-cron] Running at:", new Date().toISOString());

    const db = createDb(env.DATABASE_URL);
    const now = new Date().toISOString();

    // ── 1. Expire trial subscriptions yang sudah habis masa trialnya ─────────
    // Query: status = trialing AND trialEnd < now
    // Xendit tidak terlibat di trial, cukup update status DB saja.
    const expiredTrials = await db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.status, "trialing"),
          lt(subscriptions.trialEnd, now)
        )
      );

    for (const sub of expiredTrials) {
      await db
        .update(subscriptions)
        .set({ status: "expired", updatedAt: now })
        .where(eq(subscriptions.id, sub.id));
      console.log("[renewal-cron] Trial expired:", sub.id);
    }

    // ── 2. Finalize cancelled subscriptions setelah period berakhir ──────────
    // Query: cancelAtPeriodEnd = true AND status masih active/past_due AND currentPeriodEnd < now
    // Xendit sudah di-cancel di saat user klik cancel, jadi di sini cukup update DB.
    const toCancel = await db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.cancelAtPeriodEnd, true),
          inArray(subscriptions.status, ["active", "past_due"]),
          lt(subscriptions.currentPeriodEnd, now)
        )
      );

    for (const sub of toCancel) {
      await db
        .update(subscriptions)
        .set({ status: "cancelled", updatedAt: now })
        .where(eq(subscriptions.id, sub.id));
      console.log("[renewal-cron] Subscription finalized as cancelled:", sub.id);
    }

    console.log(
      `[renewal-cron] Done. Expired trials: ${expiredTrials.length}, Finalized cancellations: ${toCancel.length}`
    );
  },
};
