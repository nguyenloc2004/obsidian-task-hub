const pad = (n: number) => String(n).padStart(2, "0");

/** Date (giờ local) → "YYYY-MM-DD". */
export const toDateStr = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Date (giờ local) → "YYYY-MM-DDTHH:mm" (cùng format với property kiểu datetime của Obsidian). */
export const toDateTimeStr = (d: Date): string =>
  `${toDateStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export const todayStr = (): string => toDateStr(new Date());

const DATE_RE = /^(\d{4}-\d{2}-\d{2})/;
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/;

/** Đọc giá trị ngày từ frontmatter, chấp nhận "2026-12-05" hoặc "2026-12-05T14:00". */
export function parseDate(v: unknown): string | null {
  if (v instanceof Date) return toDateStr(v);
  if (typeof v !== "string") return null;
  const m = v.trim().match(DATE_RE);
  return m ? m[1] : null;
}

/** Đọc giá trị ngày giờ từ frontmatter, chấp nhận "2026-12-05T14:00" hoặc "2026-12-05 14:00". */
export function parseDateTime(v: unknown): string | null {
  if (v instanceof Date) return toDateTimeStr(v);
  if (typeof v !== "string") return null;
  const m = v.trim().match(DATETIME_RE);
  return m ? `${m[1]}T${m[2]}` : null;
}

/** "YYYY-MM-DDTHH:mm" + n phút. Chuỗi không có múi giờ được JS hiểu là giờ local. */
export function addMinutes(dateTime: string, minutes: number): string {
  const d = new Date(dateTime);
  d.setMinutes(d.getMinutes() + minutes);
  return toDateTimeStr(d);
}

/** "YYYY-MM-DD" + n ngày. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00`);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

/** Thứ 2 của tuần sau, tính từ ngày cho trước. */
export function nextMonday(date: string): string {
  const day = new Date(`${date}T00:00`).getDay(); // 0 = CN, 1 = T2
  return addDays(date, ((8 - day) % 7) || 7);
}

export const WEEKDAY_SHORT = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
export const WEEKDAY_LONG = ["Chủ nhật", "Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy"];

/** "2026-12-05" → "05/12". */
export function shortDate(date: string): string {
  const [, m, d] = date.split("-");
  return `${d}/${m}`;
}
