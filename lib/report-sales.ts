// Preserve cancelled orders in status/history views, but exclude their value
// and cancelled line quantities from sales, cost and profit calculations.
export function activeReportSales<T extends { status: string; items?: Array<{ cancelled?: boolean }> }>(orders: T[]): T[] {
  return orders.filter(order => order.status !== "Cancelled").map(order => ({
    ...order,
    items: order.items?.filter(item => !item.cancelled),
  }));
}
