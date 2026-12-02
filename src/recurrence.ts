import { addDays, toDateStr } from "./dates";

/**
 * Quy tắc lặp của task, ghi trong property `repeat`.
 * Hỗ trợ: daily | weekdays | weekly | monthly | yearly
 *         every N days | every N weeks | every N months
 *         every monday, thursday   (hoặc viết tắt: every mon, thu / every t2, t5)
 */
export type RepeatRule =
  | { kind: "days"; n: number }
  | { kind: "weeks"; n: number }
  | { kind: "months"; n: number }
  | { kind: "weekdays"; days: number[] };

export const REPEAT_PRESETS: { value: string; label: string }[] = [
  { value: "daily", label: "Hằng ngày" },
  { value: "weekdays", label: "Ngày làm việc (T2–T6)" },
  { value: "weekly", label: "Hằng tuần" },
  { value: "monthly", label: "Hằng tháng" },
];

const DAY_NAMES: Record<string, number> = {
  sunday: 0, sun: 0, cn: 0,
  monday: 1, mon: 1, t2: 1,
  tuesday: 2, tue: 2, t3: 2,
  wednesday: 3, wed: 3, t4: 3,
  thursday: 4, thu: 4, t5: 4,
  friday: 5, fri: 5, t6: 5,
  saturday: 6, sat: 6, t7: 6,
};

export function parseRepeat(v: unknown): RepeatRule | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return null;

  const simple: Record<string, RepeatRule> = {
    daily: { kind: "days", n: 1 },
    weekly: { kind: "weeks", n: 1 },
    monthly: { kind: "months", n: 1 },
    yearly: { kind: "months", n: 12 },
    weekdays: { kind: "weekdays", days: [1, 2, 3, 4, 5] },
  };
  if (simple[s]) return simple[s];

  const every = s.match(/^every (\d+) (day|days|week|weeks|month|months)$/);
  if (every) {
    const n = parseInt(every[1], 10);
    if (n < 1) return null;
    const unit = every[2];
    if (unit.startsWith("day")) return { kind: "days", n };
    if (unit.startsWith("week")) return { kind: "weeks", n };
    return { kind: "months", n };
  }

  const list = s.match(/^every (.+)$/);
  if (list) {
    const names = list[1].split(/\s*(?:,|\band\b)\s*/).filter(Boolean);
    const days = names.map((n) => DAY_NAMES[n]);
    if (days.length > 0 && days.every((d) => d !== undefined)) {
      return { kind: "weekdays", days: [...new Set(days)].sort() };
    }
  }
  return null;
}

/** Nhãn hiển thị cho một giá trị `repeat`. */
export function describeRepeat(v: string): string {
  return REPEAT_PRESETS.find((p) => p.value === v.trim().toLowerCase())?.label ?? v;
}

function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const lastDay = new Date(y, m - 1 + n + 1, 0).getDate();
  return toDateStr(new Date(y, m - 1 + n, Math.min(d, lastDay)));
}

/** Ngày kế tiếp theo quy tắc, tính từ `from` (YYYY-MM-DD). */
export function nextDate(rule: RepeatRule, from: string): string {
  switch (rule.kind) {
    case "days":
      return addDays(from, rule.n);
    case "weeks":
      return addDays(from, rule.n * 7);
    case "months":
      return addMonths(from, rule.n);
    case "weekdays": {
      for (let i = 1; i <= 7; i++) {
        const d = addDays(from, i);
        if (rule.days.includes(new Date(`${d}T00:00`).getDay())) return d;
      }
      return addDays(from, 7);
    }
  }
}

/**
 * Hạn của lần tiếp theo: nhảy từ hạn cũ cho tới khi qua khỏi hôm nay.
 * Ví dụ task hằng ngày quá hạn 3 hôm, xong hôm nay → lần sau là ngày mai (không tạo task đã quá hạn).
 */
export function nextDue(rule: RepeatRule, anchor: string, today: string): string {
  let next = nextDate(rule, anchor);
  for (let guard = 0; next <= today && guard < 5000; guard++) next = nextDate(rule, next);
  return next;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00`) - Date.parse(`${a}T00:00`)) / 86_400_000);
}
