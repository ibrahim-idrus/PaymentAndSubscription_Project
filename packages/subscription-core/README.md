# @payflow/subscription-core

> Pure business logic for subscription management. Zero infrastructure dependencies.

## What is this?

This package contains the **core business logic** of PayFlow's subscription system, extracted into pure TypeScript functions with **no dependencies on:**

- ❌ Drizzle ORM / any database
- ❌ Cloudflare Workers / Queues
- ❌ Xendit / any payment gateway
- ❌ React / any frontend framework
- ❌ Any external service

## What's Included

| Module | What it does | File |
|--------|-------------|------|
| **types** | Domain models (Subscription, Plan, Order, etc.) | `src/types.ts` |
| **state-machine** | Valid status transitions, lifecycle rules | `src/state-machine.ts` |
| **billing** | Period calculations, trial dates, renewal detection | `src/billing.ts` |
| **pricing** | Proration, discounts, tax, currency formatting | `src/pricing.ts` |
| **idempotency** | Key generation for duplicate prevention | `src/idempotency.ts` |
| **validation** | Plan/order/subscription validation rules | `src/validation.ts` |

## Why Extract This?

**Problem:** Your subscription logic was scattered across 6 workers and tightly coupled to Cloudflare + Xendit.

**Solution:** Put all the "what should happen" rules in one place. The workers just call these functions with their data.

**Result:** You can reuse this package in:
- Another Cloudflare Workers project
- An AWS Lambda project
- A Node.js Express API
- A Next.js app
- Any JavaScript/TypeScript environment

## Installation

This is a workspace package. Import it from any app or package in the monorepo:

```typescript
import {
  // State machine
  canTransition,
  isSubscriptionLive,
  canCancelSubscription,

  // Billing
  calculateBillingPeriod,
  calculateNextRenewalDate,
  isRenewalDue,

  // Pricing
  calculateProration,
  formatAmount,
  applyDiscount,

  // Idempotency
  generateIdempotencyKey,
  buildRenewalIdempotencyKey,

  // Validation
  validatePlan,
  assertValidSubscription,

  // Types
  type Subscription,
  type Plan,
  type Order,
} from "@payflow/subscription-core";
```

## Usage Examples

### 1. Check if a subscription can be cancelled

```typescript
import { canCancelSubscription } from "@payflow/subscription-core";

const canCancel = canCancelSubscription("active", false);
// → true

const canCancel2 = canCancelSubscription("active", true);
// → false (already scheduled for cancellation)
```

### 2. Calculate the next billing period

```typescript
import { calculateBillingPeriod } from "@payflow/subscription-core";

const period = calculateBillingPeriod({
  billingCycle: "monthly",
  startDate: new Date("2026-01-15"),
});

// period.end = Date("2026-02-15")
// period.durationDays = 31
```

### 3. Validate a plan before saving

```typescript
import { validatePlan } from "@payflow/subscription-core";

const result = validatePlan({
  id: "plan-123",
  name: "Pro Monthly",
  price: 99000,
  currency: "IDR",
  billingCycle: "monthly",
  trialDays: 14,
  isActive: true,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
});

if (!result.isValid) {
  console.error(result.errors); // ["Plan price cannot be negative"]
}
```

### 4. Check state transition validity

```typescript
import { assertValidTransition } from "@payflow/subscription-core";

// This will throw with a descriptive error:
assertValidTransition("cancelled", "past_due");
// ❌ Error: Invalid subscription transition: "cancelled" → "past_due".
//    Valid next statuses from "cancelled" are: active
```

### 5. Generate a deterministic renewal key

```typescript
import { buildRenewalIdempotencyKey } from "@payflow/subscription-core";

const key = await buildRenewalIdempotencyKey(
  "user-123",
  "sub-456",
  "2026-04-01T00:00:00Z"
);
// → "renewal:3f9a2b1c4d5e6f70"
// Calling again with same args = same key (prevents double-charging)
```

### 6. Format amounts for display

```typescript
import { formatAmount } from "@payflow/subscription-core";

formatAmount(99000, "IDR"); // → "Rp 99.000"
formatAmount(9900, "USD");  // → "$99.00"
formatAmount(100, "JPY");   // → "¥100"
```

## How Workers Should Use This

**Before (tight coupling):**
```typescript
// apps/subscription-worker/src/index.ts (OLD)
// Direct DB operations mixed with business logic
await db.update(subscriptions)
  .set({ status: "active" })
  .where(eq(subscriptions.id, id));
```

**After (clean separation):**
```typescript
// apps/subscription-worker/src/index.ts (NEW)
// 1. Validate the transition
import { assertValidTransition } from "@payflow/subscription-core";
assertValidTransition(oldStatus, "active");

// 2. Your worker handles the infrastructure (DB, queues, API calls)
await db.update(subscriptions).set({ status: "active" }).where(eq(subscriptions.id, id));

// 3. Business logic stays pure and reusable
```

## Package Structure

```
packages/subscription-core/
├── package.json          # Zero runtime dependencies!
├── tsconfig.json
└── src/
    ├── index.ts          # Public API exports
    ├── types.ts          # Domain models
    ├── state-machine.ts   # Status transitions
    ├── billing.ts         # Date calculations
    ├── pricing.ts         # Money math
    ├── idempotency.ts     # Key generation
    └── validation.ts      # Input validation
```

## Dependencies

**Runtime:** None 🎉

**Dev:** `typescript` (for type checking only)

## Next Steps

1. **Refactor workers** to import business logic from this package instead of inlining it
2. **Add unit tests** — since this is pure logic, it's 100% testable without mocks
3. **Publish** — if you want to use this in other projects outside the monorepo, consider publishing to npm or a private registry

---

_Maintained as part of the PayFlow monorepo._
