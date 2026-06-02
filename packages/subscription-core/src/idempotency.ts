/**
 * idempotency.ts — Duplicate Request Prevention (Infrastructure-Agnostic)
 *
 * Pure functions for generating idempotency keys.
 * No dependency on crypto.getRandomValues — uses Math.random as fallback
 * for environments where Web Crypto is unavailable (e.g., some test runners).
 *
 * For production, prefer the crypto-aware version in @payflow/utils.
 * This version is designed for maximum portability.
 */

// =============================================================================
// RANDOM IDEMPOTENCY KEY
// =============================================================================

/**
 * Generate a unique idempotency key.
 *
 * Format: `{prefix}_{timestamp}_{randomHex}`
 * Example: "order_1714000000000_a3f9c2b1d4e7f820"
 *
 * @param prefix - Optional label (e.g. "order", "invoice", "refund")
 * @returns A unique string to use as an idempotency key
 */
export function generateIdempotencyKey(prefix?: string): string {
  const timestamp = Date.now();

  // Try crypto.getRandomValues first (available in Cloudflare Workers, Node 18+, browsers)
  // Fall back to Math.random for environments without Web Crypto
  let randomHex: string;
  try {
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      const randomBytes = new Uint8Array(8);
      crypto.getRandomValues(randomBytes);
      randomHex = Array.from(randomBytes)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } else {
      throw new Error("Web Crypto not available");
    }
  } catch {
    // Fallback: Math.random (not cryptographically secure, but fine for idempotency)
    randomHex = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  }

  return prefix ? `${prefix}_${timestamp}_${randomHex}` : `${timestamp}_${randomHex}`;
}

// =============================================================================
// DETERMINISTIC IDEMPOTENCY KEY
// =============================================================================

/**
 * Generate a deterministic idempotency key from a fixed input.
 * Produces the SAME key for the same input every time.
 *
 * @param namespace - A label for the context (e.g. "renewal")
 * @param input - The unique business identifier
 * @returns A stable idempotency key (namespace + hash prefix)
 *
 * @example
 * const key = await deterministicKey("renewal", `${userId}:${planId}:2026-04`);
 * // → "renewal:3f9a2b1c4d5e6f70"
 */
export async function deterministicKey(
  namespace: string,
  input: string
): Promise<string> {
  // Use Web Crypto API for SHA-256 if available
  let hashHex: string;

  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const enc = new TextEncoder();
      const hashBuf = await crypto.subtle.digest("SHA-256", enc.encode(input));
      hashHex = Array.from(new Uint8Array(hashBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 16);
    } else {
      throw new Error("Web Crypto not available");
    }
  } catch {
    // Fallback: simple string hash (not cryptographically secure, but deterministic)
    hashHex = simpleHash(input).slice(0, 16);
  }

  return `${namespace}:${hashHex}`;
}

/**
 * Simple non-cryptographic hash for environments without Web Crypto.
 * This is DETERMINISTIC (same input → same output) but NOT cryptographically secure.
 * Use only as fallback.
 */
function simpleHash(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  // Convert to positive hex string, padded to 16 chars
  const hex = Math.abs(hash).toString(16).padStart(16, "0");
  return hex;
}

// =============================================================================
// RENEWAL KEY BUILDER
// =============================================================================

/**
 * Build a deterministic input string for renewal idempotency keys,
 * then hash it into a stable key.
 *
 * @param userId - User ID
 * @param subscriptionId - Subscription ID
 * @param periodStart - Start of billing period (ISO string)
 * @returns Deterministic idempotency key for this renewal
 */
export async function buildRenewalIdempotencyKey(
  userId: string,
  subscriptionId: string,
  periodStart: string
): Promise<string> {
  const input = `${userId}:${subscriptionId}:${periodStart}`;
  return deterministicKey("renewal", input);
}
