// Discount codes (e.g. for influencer collaborations or seasonal campaigns).
//
// To add a new code (say, for Valentine's Day), add an entry below and
// redeploy. Codes are case-insensitive. The discount applies to products only
// (not to shipping), and the minimum order is measured on the product
// subtotal before the discount.
//
// Times are in UTC; Portugal is UTC+0 in winter, so "23:59:59Z" is the end of
// that day in Lisbon.

export type DiscountCode = {
  percent: number; // whole percent off the product subtotal, e.g. 10
  minSubtotalCents: number; // minimum product subtotal before discount
  validFrom?: string; // ISO date-time; omitted = valid immediately
  validUntil: string; // ISO date-time, inclusive
};

export const DISCOUNT_CODES: Record<string, DiscountCode> = {
  // Joana Fialho (Instagram) — Christmas 2026 collaboration.
  JOANA10: { percent: 10, minSubtotalCents: 3500, validUntil: "2026-12-24T23:59:59Z" },
};

export type DiscountRejection = "discount_invalid" | "discount_expired" | "discount_min_order";

export type DiscountEvaluation =
  | { ok: true; code: string; percent: number; discountCents: number }
  | { ok: false; reason: DiscountRejection; minSubtotalCents?: number };

export function normaliseCode(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .slice(0, 32);
}

/** Look up a code and check its dates (not the order minimum). */
export function lookupCode(
  raw: unknown,
  now: Date = new Date()
): { ok: true; code: string; rule: DiscountCode } | { ok: false; reason: DiscountRejection } {
  const code = normaliseCode(raw);
  const rule = code ? DISCOUNT_CODES[code] : undefined;
  if (!rule) return { ok: false, reason: "discount_invalid" };
  const t = now.getTime();
  if (rule.validFrom && t < Date.parse(rule.validFrom)) return { ok: false, reason: "discount_invalid" };
  if (t > Date.parse(rule.validUntil)) return { ok: false, reason: "discount_expired" };
  return { ok: true, code, rule };
}

/** Full check against an order's product subtotal (in cents). */
export function evaluateCode(raw: unknown, subtotalCents: number, now: Date = new Date()): DiscountEvaluation {
  const found = lookupCode(raw, now);
  if (!found.ok) return found;
  const { code, rule } = found;
  if (subtotalCents < rule.minSubtotalCents) {
    return { ok: false, reason: "discount_min_order", minSubtotalCents: rule.minSubtotalCents };
  }
  const discountCents = Math.round((subtotalCents * rule.percent) / 100);
  return { ok: true, code, percent: rule.percent, discountCents };
}

/**
 * Items as shown in emails/notifications: the stored lines plus a negative
 * "Desconto" line, so every email template shows the discount without
 * needing its own discount logic. Never pass the result to Moloni.
 */
export function itemsForDisplay<T extends { name: string; quantity: number; unitPriceEur: number }>(
  items: T[],
  discount?: { code: string; percent: number; amountEur: number }
): { name: string; quantity: number; unitPriceEur: number }[] {
  const lines = items.map((i) => ({ name: i.name, quantity: i.quantity, unitPriceEur: i.unitPriceEur }));
  if (discount && discount.amountEur > 0) {
    lines.push({
      name: `Desconto ${discount.code} (-${discount.percent}%)`,
      quantity: 1,
      unitPriceEur: -discount.amountEur,
    });
  }
  return lines;
}
