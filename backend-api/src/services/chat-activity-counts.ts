export function calendarDayFormatter(timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (timestamp: number) => {
    const parts = formatter.formatToParts(timestamp * 1000);
    const get = (type: string) => parts.find(part => part.type === type)!.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  };
}

/** Aggregate timestamps into local calendar days, including historical DST offsets. */
export function countActivityDays(rows: Array<{ timestamp: number; count: number }>, timeZone: string): Record<string, number> {
  const localDay = calendarDayFormatter(timeZone);
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const day = localDay(row.timestamp);
    counts[day] = (counts[day] || 0) + row.count;
  }
  return counts;
}
