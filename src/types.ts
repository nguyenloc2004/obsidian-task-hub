import type { TFile } from "obsidian";

export type TaskStatus = "todo" | "in-progress" | "done";
export type Priority = "urgent" | "high" | "medium" | "low" | "none";

export const STATUSES: { id: TaskStatus; label: string }[] = [
  { id: "todo", label: "Chưa làm" },
  { id: "in-progress", label: "Đang làm" },
  { id: "done", label: "Đã xong" },
];

export const PRIORITIES: { id: Priority; label: string }[] = [
  { id: "urgent", label: "Khẩn cấp" },
  { id: "high", label: "Cao" },
  { id: "medium", label: "Trung bình" },
  { id: "low", label: "Thấp" },
  { id: "none", label: "Không" },
];

/** Màu do người dùng chọn; dùng biến màu của theme Obsidian (--color-red, ...) nên hợp cả light & dark. */
export type TaskColor = "red" | "orange" | "yellow" | "green" | "cyan" | "blue" | "purple" | "pink";

export const TASK_COLORS: { id: TaskColor; label: string }[] = [
  { id: "red", label: "Đỏ" },
  { id: "orange", label: "Cam" },
  { id: "yellow", label: "Vàng" },
  { id: "green", label: "Xanh lá" },
  { id: "cyan", label: "Xanh ngọc" },
  { id: "blue", label: "Xanh dương" },
  { id: "purple", label: "Tím" },
  { id: "pink", label: "Hồng" },
];

/** Số ô checklist "- [ ]" / "- [x]" trong note task. */
export interface Checklist {
  done: number;
  total: number;
}

/** Một task = một note trong thư mục task, thông tin nằm ở frontmatter. */
export interface Task {
  /** ID cố định (property `id`), không đổi khi đổi tên / chuyển thư mục. null = chưa được gán. */
  id: string | null;
  file: TFile;
  title: string;
  status: TaskStatus;
  priority: Priority;
  /** Hạn chót, dạng YYYY-MM-DD. */
  due: string | null;
  /** Khung giờ làm, dạng YYYY-MM-DDTHH:mm. */
  start: string | null;
  end: string | null;
  project: string | null;
  /** Ngày chuyển sang "Đã xong" (YYYY-MM-DD). Thiếu thì lấy ngày sửa file gần nhất. */
  completed: string | null;
  /** Màu tự chọn; null = màu theo trạng thái. */
  color: TaskColor | null;
  /** Thứ tự kéo thả trong cột (sắp xếp thủ công). */
  order: number | null;
  /** Đường dẫn task cha (property `parent` trỏ tới một task khác). */
  parent: string | null;
  /** Quy tắc lặp (property `repeat`), xem recurrence.ts. */
  repeat: string | null;
  checklist: Checklist | null;
}

/** out: task link tới note; in: note link tới task; both: cả hai. */
export type LinkDirection = "out" | "in" | "both";

export interface RelatedNote {
  file: TFile;
  direction: LinkDirection;
  isTask: boolean;
}

/** Giá trị null = xoá thuộc tính; không có key = giữ nguyên. */
export interface Schedule {
  due?: string | null;
  start?: string | null;
  end?: string | null;
}

export interface NewTaskInit extends Schedule {
  status?: TaskStatus;
  /** Task cha (tạo task con). */
  parent?: TFile;
  repeat?: string;
}
