import type { Priority, Task } from "./types";

export type SortMode = "manual" | "priority" | "due";

export const SORT_LABELS: Record<SortMode, string> = {
  manual: "Thủ công",
  priority: "Ưu tiên",
  due: "Hạn",
};

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };

const dueKey = (t: Task) => t.due ?? "9999";

/** Ưu tiên cao trước, rồi hạn gần trước, rồi theo tên. */
export function byPriority(a: Task, b: Task): number {
  return (
    PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
    dueKey(a).localeCompare(dueKey(b)) ||
    a.title.localeCompare(b.title)
  );
}

/** Hạn gần trước (không có hạn xuống cuối), rồi ưu tiên. */
export function byDue(a: Task, b: Task): number {
  return dueKey(a).localeCompare(dueKey(b)) || byPriority(a, b);
}

/** Theo `order` do người dùng kéo thả; task chưa có order nằm dưới, xếp theo ưu tiên. */
export function byManual(a: Task, b: Task): number {
  if (a.order === null && b.order === null) return byPriority(a, b);
  if (a.order === null) return 1;
  if (b.order === null) return -1;
  return a.order - b.order || byPriority(a, b);
}

/** Cột "Đã xong": xong gần nhất lên đầu. */
export function byCompletedDesc(a: Task, b: Task): number {
  return (b.completed ?? "").localeCompare(a.completed ?? "") || a.title.localeCompare(b.title);
}

export const SORTERS: Record<SortMode, (a: Task, b: Task) => number> = {
  manual: byManual,
  priority: byPriority,
  due: byDue,
};
