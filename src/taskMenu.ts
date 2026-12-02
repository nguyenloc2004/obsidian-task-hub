import { App, Menu, MenuPositionDef } from "obsidian";
import { addDays, nextMonday, todayStr } from "./dates";
import { ConfirmModal, TextPromptModal } from "./modals";
import { REPEAT_PRESETS, describeRepeat } from "./recurrence";
import type { TaskStore } from "./taskStore";
import { PRIORITIES, STATUSES, TASK_COLORS, Task, TaskStatus } from "./types";

export interface TaskMenuHandlers {
  select(path: string): void;
  open(path: string, where: "tab" | "split"): void;
  linkExisting(task: Task): void;
  createNote(task: Task): void;
  createSubtask(task: Task): void;
}

const STATUS_ICON: Record<TaskStatus, string> = {
  todo: "circle",
  "in-progress": "loader",
  done: "check",
};

/** Menu chuột phải cho một task (dùng chung cho board và lịch). */
export function showTaskMenu(evt: MouseEvent, app: App, store: TaskStore, task: Task, h: TaskMenuHandlers): void {
  const path = task.file.path;
  const pos: MenuPositionDef = { x: evt.clientX, y: evt.clientY };
  const menu = new Menu();

  menu.addItem((i) => i.setTitle("Xem chi tiết").setIcon("info").onClick(() => h.select(path)));
  menu.addItem((i) => i.setTitle("Mở note").setIcon("file-text").onClick(() => h.open(path, "tab")));
  menu.addItem((i) => i.setTitle("Mở bên cạnh").setIcon("external-link").onClick(() => h.open(path, "split")));

  menu.addSeparator();
  for (const s of STATUSES) {
    menu.addItem((i) =>
      i
        .setTitle(s.label)
        .setIcon(STATUS_ICON[s.id])
        .setChecked(task.status === s.id)
        .onClick(() => void store.setStatus(task, s.id)),
    );
  }

  menu.addSeparator();
  menu.addItem((i) => i.setTitle("Ưu tiên…").setIcon("flag").onClick(() => later(() => priorityMenu(pos, store, task))));
  menu.addItem((i) => i.setTitle("Màu…").setIcon("palette").onClick(() => later(() => colorMenu(pos, store, task))));
  menu.addItem((i) => i.setTitle("Lặp lại…").setIcon("repeat").onClick(() => later(() => repeatMenu(pos, store, task))));
  menu.addItem((i) => i.setTitle("Đặt hạn…").setIcon("calendar").onClick(() => later(() => dueMenu(pos, store, task, h))));
  if (task.start) {
    menu.addItem((i) =>
      i.setTitle("Bỏ khung giờ").setIcon("clock").onClick(() => void store.setSchedule(task, { start: null, end: null })),
    );
  }

  menu.addSeparator();
  menu.addItem((i) => i.setTitle("Gắn note có sẵn").setIcon("link").onClick(() => h.linkExisting(task)));
  menu.addItem((i) => i.setTitle("Tạo note mới cho task").setIcon("file-plus").onClick(() => h.createNote(task)));
  menu.addItem((i) => i.setTitle("Thêm task con").setIcon("list-tree").onClick(() => h.createSubtask(task)));

  menu.addSeparator();
  menu.addItem((i) =>
    i
      .setTitle("Đổi tên")
      .setIcon("pencil")
      .onClick(() =>
        new TextPromptModal(app, "Đổi tên task", "Tên mới...", (title) => void store.renameTask(task, title), {
          initial: task.title,
          submitText: "Đổi tên",
        }).open(),
      ),
  );
  menu.addItem((i) =>
    i.setTitle("Lưu trữ").setIcon("archive").onClick(() => void store.archiveTask(task)),
  );
  menu.addItem((i) =>
    i
      .setTitle("Xoá task")
      .setIcon("trash")
      .setWarning(true)
      .onClick(() =>
        new ConfirmModal(app, "Xoá task?", `Note "${task.title}" sẽ được chuyển vào thùng rác.`, "Xoá", () =>
          void app.fileManager.trashFile(task.file),
        ).open(),
      ),
  );

  menu.showAtMouseEvent(evt);
}

/** Mở menu con sau khi menu cha đã đóng hẳn (Obsidian chưa có API submenu công khai). */
function later(fn: () => void): void {
  window.setTimeout(fn, 10);
}

function priorityMenu(pos: MenuPositionDef, store: TaskStore, task: Task): void {
  const menu = new Menu();
  for (const p of PRIORITIES) {
    menu.addItem((i) =>
      i
        .setTitle(p.label)
        .setIcon("flag")
        .setChecked(task.priority === p.id)
        .onClick(() => void store.setPriority(task, p.id)),
    );
  }
  menu.showAtPosition(pos);
}

/** Tiêu đề menu có chấm màu phía trước (setTitle nhận DocumentFragment). */
function swatchTitle(colorClass: string, label: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const row = frag.createSpan({ cls: "th-menu-swatch-row" });
  row.createSpan({ cls: `th-swatch ${colorClass}` });
  row.createSpan({ text: label });
  return frag;
}

function colorMenu(pos: MenuPositionDef, store: TaskStore, task: Task): void {
  const menu = new Menu();
  menu.addItem((i) =>
    i
      .setTitle(swatchTitle("th-swatch-none", "Theo trạng thái"))
      .setChecked(task.color === null)
      .onClick(() => void store.setColor(task, null)),
  );
  menu.addSeparator();
  for (const c of TASK_COLORS) {
    menu.addItem((i) =>
      i
        .setTitle(swatchTitle(`th-color-${c.id}`, c.label))
        .setChecked(task.color === c.id)
        .onClick(() => void store.setColor(task, c.id)),
    );
  }
  menu.showAtPosition(pos);
}

function repeatMenu(pos: MenuPositionDef, store: TaskStore, task: Task): void {
  const current = task.repeat?.toLowerCase() ?? null;
  const menu = new Menu();
  menu.addItem((i) =>
    i.setTitle("Không lặp").setChecked(current === null).onClick(() => void store.setRepeat(task, null)),
  );
  menu.addSeparator();
  for (const p of REPEAT_PRESETS) {
    menu.addItem((i) =>
      i
        .setTitle(p.label)
        .setIcon("repeat")
        .setChecked(current === p.value)
        .onClick(() => void store.setRepeat(task, p.value)),
    );
  }
  if (current && !REPEAT_PRESETS.some((p) => p.value === current)) {
    menu.addSeparator();
    menu.addItem((i) => i.setTitle(`Tuỳ chỉnh: ${describeRepeat(task.repeat ?? "")}`).setChecked(true).setDisabled(true));
  }
  menu.showAtPosition(pos);
}

function dueMenu(pos: MenuPositionDef, store: TaskStore, task: Task, h: TaskMenuHandlers): void {
  const today = todayStr();
  const options: [string, string][] = [
    ["Hôm nay", today],
    ["Ngày mai", addDays(today, 1)],
    ["Thứ 2 tuần sau", nextMonday(today)],
  ];
  const menu = new Menu();
  for (const [label, date] of options) {
    menu.addItem((i) =>
      i
        .setTitle(label)
        .setIcon("calendar")
        .setChecked(task.due === date)
        .onClick(() => void store.setSchedule(task, { due: date })),
    );
  }
  menu.addItem((i) => i.setTitle("Chọn ngày khác…").setIcon("calendar-days").onClick(() => h.select(task.file.path)));
  if (task.due) {
    menu.addSeparator();
    menu.addItem((i) => i.setTitle("Xoá hạn").setIcon("x").onClick(() => void store.setSchedule(task, { due: null })));
  }
  menu.showAtPosition(pos);
}
