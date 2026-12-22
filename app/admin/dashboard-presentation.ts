/** Read-only chart projections. These never modify orders or inventory. */
export function revenueTrend(orders: { date: string; total: string }[]) {
  const totals = new Map<string, number>();
  for (const order of orders) {
    const day = order.date.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    totals.set(day, (totals.get(day) || 0) + (Number(order.total.replace(/[^0-9.]/g, "")) || 0));
  }
  const dates = [...totals.keys()].sort();
  const monthly = dates.length > 8;
  const grouped = new Map<string, number>();
  for (const [date, total] of [...totals].sort(([a], [b]) => a.localeCompare(b))) {
    const key = monthly ? date.slice(0, 7) : date;
    grouped.set(key, (grouped.get(key) || 0) + total);
  }
  const points = [...grouped].map(([date, value]) => ({
    date, value,
    label: new Date(`${date.length === 7 ? `${date}-01` : date}T12:00:00`).toLocaleDateString("en-IN", monthly ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" }),
  }));
  const maximum = Math.max(100, ...points.map((point) => point.value));
  const ceiling = Math.ceil(maximum / 100) * 100;
  const plotted = points.map((point, index) => ({ ...point, x: points.length === 1 ? 320 : 8 + index * 624 / (points.length - 1), y: 170 - point.value / ceiling * 155 }));
  const line = plotted.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" ");
  return { points: plotted, ceiling, line, area: plotted.length > 1 ? `${line} L${plotted[plotted.length - 1].x},170 L${plotted[0].x},170 Z` : "" };
}

export function orderDistribution(orders: { status: string }[]) {
  const definitions = [
    { label: "Delivered", color: "#7b1828" },
    { label: "Processing", color: "#cf7c68" },
    { label: "Packed", color: "#e7bda0" },
    { label: "Shipped", color: "#d6a16f" },
    { label: "Cancelled", color: "#cbbfba" },
  ];
  const statuses = definitions.map((entry) => ({ ...entry, count: orders.filter((order) => order.status === entry.label).length }));
  let cumulative = 0;
  const stops = statuses.filter((entry) => entry.count).map((entry) => {
    const start = cumulative;
    cumulative += entry.count / orders.length * 100;
    return `${entry.color} ${start}% ${cumulative}%`;
  });
  return { statuses, background: stops.length ? `conic-gradient(${stops.join(",")})` : "#e8ddd7" };
}
