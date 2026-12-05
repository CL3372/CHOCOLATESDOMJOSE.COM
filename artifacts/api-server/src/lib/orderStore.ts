import { db, ensureSchema, pendingOrdersTable, processedPaymentsTable } from "@workspace/db";
import { eq, lt } from "drizzle-orm";

export type StoredOrderItem = {
  reference: string;
  name: string;
  quantity: number;
  unitPriceEur: number;
  // Percent off this line (from a discount code). Product lines only — the
  // shipping line never carries a discount.
  discountPercent?: number;
};

export type Lang = "PT" | "EN" | "DE" | "NL";

export type StoredOrder = {
  customer: {
    name: string;
    email: string;
    phone: string;
    nif?: string;
  };
  shipping: {
    address: string;
    postcode: string;
    city: string;
    country: string;
  };
  items: StoredOrderItem[];
   totalEur: number;
  lang: Lang;
  // Discount code applied at checkout (totalEur already includes it).
  discount?: { code: string; percent: number; amountEur: number };
  // Which abandoned-checkout recovery emails have already gone out for this
  // order, so the daily cron never sends the same stage twice.
  remindersSent?: ("reminder" | "proof" | "deadline")[];
};

const TTL_MS = 24 * 60 * 60 * 1000;
const PROCESSED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Persist a pending order keyed by orderKey. Uses Postgres so it survives
 * container restarts and works across multiple server instances (the
 * deployment may run more than one process behind a load balancer).
 */
export async function setPendingOrder(orderKey: string, order: StoredOrder): Promise<void> {
  await ensureSchema();
  await db
    .insert(pendingOrdersTable)
    .values({ orderKey, data: order })
    .onConflictDoUpdate({
      target: pendingOrdersTable.orderKey,
      set: { data: order, createdAt: new Date() },
    });
}

export async function getPendingOrder(orderKey: string): Promise<StoredOrder | undefined> {
  await ensureSchema();
  const rows = await db
    .select()
    .from(pendingOrdersTable)
    .where(eq(pendingOrdersTable.orderKey, orderKey))
    .limit(1);

  const row = rows[0];
  if (!row) return undefined;

  if (Date.now() - row.createdAt.getTime() > TTL_MS) {
    await db.delete(pendingOrdersTable).where(eq(pendingOrdersTable.orderKey, orderKey));
    return undefined;
  }

  return row.data as StoredOrder;
}

/**
 * List every still-pending (unpaid) order, regardless of age — used by the
 * cart-recovery cron, which needs to see orders older than the 24h TTL that
 * getPendingOrder() enforces for invoice-matching. Does not delete anything;
 * the cron decides what's too old to bother with.
 */
export async function listPendingOrders(): Promise<
  { orderKey: string; data: StoredOrder; createdAt: Date }[]
> {
  await ensureSchema();
  const rows = await db.select().from(pendingOrdersTable);
  return rows.map((row) => ({
    orderKey: row.orderKey,
    data: row.data as StoredOrder,
    createdAt: row.createdAt,
  }));
}

/** Overwrite the stored data for a pending order (e.g. to record that a
 * recovery email stage was just sent), without touching its createdAt. */
export async function updatePendingOrderData(orderKey: string, data: StoredOrder): Promise<void> {
  await ensureSchema();
  await db
    .update(pendingOrdersTable)
    .set({ data })
    .where(eq(pendingOrdersTable.orderKey, orderKey));
}
export async function deletePendingOrder(orderKey: string): Promise<void> {
  await ensureSchema();
  await db.delete(pendingOrdersTable).where(eq(pendingOrdersTable.orderKey, orderKey));
}

/**
 * Atomically reserve a payment id so duplicate webhook deliveries from EasyPay
 * don't double-issue invoices or double-send notifications. Returns true if
 * this caller wins the race, false if another caller already reserved it.
 */
export async function tryReservePayment(paymentId: string): Promise<boolean> {
  await ensureSchema();
  if (!paymentId || paymentId === "-") return true;

  // Best-effort GC of expired entries (cheap, runs in same connection)
  const cutoff = new Date(Date.now() - PROCESSED_TTL_MS);
  await db.delete(processedPaymentsTable).where(lt(processedPaymentsTable.processedAt, cutoff));

  const inserted = await db
    .insert(processedPaymentsTable)
    .values({ paymentId })
    .onConflictDoNothing()
    .returning({ paymentId: processedPaymentsTable.paymentId });

  return inserted.length > 0;
}

/** Release a reservation (call on failure so retries can proceed). */
export async function releasePayment(paymentId: string): Promise<void> {
  await ensureSchema();
  if (!paymentId) return;
  await db.delete(processedPaymentsTable).where(eq(processedPaymentsTable.paymentId, paymentId));
}
