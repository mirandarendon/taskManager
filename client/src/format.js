// Small date/time formatting helpers, shared by the components.
// They use the browser's locale and timezone, so times appear the way the user expects.

// "2026-12-04" must be read as a LOCAL date. new Date("2026-12-04") would treat it as
// midnight UTC, which shows up as Dec 3 for anyone west of London.
export function parseDue(due) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    const [y, m, d] = due.split('-').map(Number);
    return { date: new Date(y, m - 1, d), hasTime: false };
  }
  return { date: new Date(due), hasTime: true };
}

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

// A stable key for grouping by day, e.g. "2026-12-04".
export function dayKey(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// "Today", "Tomorrow", "Yesterday", or e.g. "Friday, Dec 4".
export function dayLabel(date, now = new Date()) {
  const diffDays = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

export function formatTime(date) {
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

// "Due Fri, Dec 4" or "Due Fri, Dec 4, 3:00 PM"
export function formatDue(due) {
  const { date, hasTime } = parseDue(due);
  const day = date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return `Due ${day}${hasTime ? `, ${formatTime(date)}` : ''}`;
}

// A due date is overdue once the whole day (or the exact time, if given) has passed.
export function isOverdue(due, now = new Date()) {
  const { date, hasTime } = parseDue(due);
  return hasTime ? date < now : startOfDay(date) < startOfDay(now);
}
