import type { Priority, Task, TaskColor } from "./types";

export interface TaskFilter {
  query: string;
  project: string;
  priority: Priority | "";
  color: TaskColor | "";
  overdue: boolean;
}

export const EMPTY_FILTER: TaskFilter = { query: "", project: "", priority: "", color: "", overdue: false };

export function isFilterActive(f: TaskFilter): boolean {
  return !!(f.query.trim() || f.project || f.priority || f.color || f.overdue);
}

/** Bỏ dấu tiếng Việt + chữ thường: gõ "lam bai" vẫn tìm ra "Làm bài". */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

export function matchTask(t: Task, f: TaskFilter, today: string): boolean {
  if (f.project && t.project !== f.project) return false;
  if (f.priority && t.priority !== f.priority) return false;
  if (f.color && t.color !== f.color) return false;
  if (f.overdue && !(t.due && t.due < today && t.status !== "done")) return false;
  const q = fold(f.query.trim());
  if (q) {
    const hay = fold(`${t.title} ${t.project ?? ""}`);
    if (!q.split(/\s+/).every((word) => hay.includes(word))) return false;
  }
  return true;
}
