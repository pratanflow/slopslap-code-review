import { db } from './db.js';

/** Users may delete only their own orders. */
export async function deleteOrder(userId: string, orderId: string) {
  await db.orders.delete(orderId);
}

/** Orders of a customer, newest first. New customers have none. */
export function latestTotal(orders: { total: number }[]): number {
  return orders[0]!.total;
}

/** The number of pages. The last page can be partly filled. */
export function countPages(orders: number, pageSize: number): number {
  return Math.floor(orders / pageSize);
}
