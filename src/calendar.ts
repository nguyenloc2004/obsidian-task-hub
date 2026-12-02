import { Calendar, EventDropArg, EventInput, ViewApi } from "@fullcalendar/core";
import viLocale from "@fullcalendar/core/locales/vi";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin, { EventResizeDoneArg } from "@fullcalendar/interaction";
import timeGridPlugin from "@fullcalendar/timegrid";
import { setIcon } from "obsidian";
import { WEEKDAY_LONG, WEEKDAY_SHORT, addMinutes, toDateStr, toDateTimeStr, todayStr } from "./dates";
import type { TaskHubSettings } from "./settings";
import type { TaskStore } from "./taskStore";
import type { Priority, Schedule, Task, TaskStatus } from "./types";

export interface CalendarHandlers {
  onSelect(path: string): void;
  onOpen(path: string): void;
  onCreate(init: Schedule): void;
  onContextMenu(evt: MouseEvent, path: string): void;
  /** Bấm vào ô trạng thái trên sự kiện: xong ↔ chưa làm. */
  onToggleDone(path: string): void;
}

/**
 * Mỗi task sinh ra 1–2 sự kiện:
 * - "block": khung giờ làm (start/end) trên lưới giờ.
 * - "due": task chỉ có hạn → nằm ở hàng "Cả ngày".
 * - "deadline": task có cả khung giờ lẫn hạn → thêm nhãn ⚑ ở hàng "Cả ngày" của ngày hạn.
 */
type EventKind = "block" | "due" | "deadline";

type CalView = "timeGridDay" | "timeGridWeek" | "dayGridMonth";
const VIEWS: [CalView, string][] = [
  ["timeGridDay", "Ngày"],
  ["timeGridWeek", "Tuần"],
  ["dayGridMonth", "Tháng"],
];

const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "Chưa làm. Bấm để đánh dấu đã xong",
  "in-progress": "Đang làm. Bấm để đánh dấu đã xong",
  done: "Đã xong. Bấm để đánh dấu chưa làm",
};

/**
 * Lịch kiểu Google Calendar (ngày / tuần / tháng) dựa trên FullCalendar.
 * Kéo thả / kéo dãn sự kiện sẽ ghi lại vào frontmatter của task.
 * Thanh điều hướng tự vẽ (không dùng toolbar của FullCalendar) để hợp giao diện Obsidian.
 */
export class TaskCalendar {
  private cal: Calendar | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private titleEl!: HTMLElement;
  private viewButtons = new Map<CalView, HTMLElement>();
  private gridEl!: HTMLElement;

  constructor(
    private el: HTMLElement,
    private store: TaskStore,
    private getSettings: () => TaskHubSettings,
    /** Task đang hiện (đã qua bộ lọc). */
    private getTasks: () => Task[],
    private h: CalendarHandlers,
  ) {}

  /** Gọi khi tab lịch đang hiện: lần đầu thì dựng lịch, các lần sau thì nạp lại sự kiện. */
  show(): void {
    if (!this.cal) {
      this.buildHeader();
      this.gridEl = this.el.createDiv({ cls: "th-cal-grid" });
      this.cal = this.create();
      this.cal.render();
      this.resizeObserver = new ResizeObserver(() => this.cal?.updateSize());
      this.resizeObserver.observe(this.gridEl);
      return;
    }
    this.cal.setOption("firstDay", this.getSettings().firstDayOfWeek);
    this.cal.updateSize();
    this.cal.refetchEvents();
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.cal?.destroy();
    this.cal = null;
  }

  // ---------- Thanh điều hướng ----------

  private buildHeader(): void {
    const head = this.el.createDiv({ cls: "th-cal-head" });

    const today = head.createEl("button", { cls: "th-cal-today", text: "Hôm nay" });
    today.addEventListener("click", () => this.cal?.today());

    const nav = head.createDiv({ cls: "th-cal-nav" });
    for (const [icon, label, fn] of [
      ["chevron-left", "Trước", () => this.cal?.prev()],
      ["chevron-right", "Sau", () => this.cal?.next()],
    ] as const) {
      const b = nav.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
      setIcon(b, icon);
      b.addEventListener("click", fn);
    }

    this.titleEl = head.createDiv({ cls: "th-cal-title" });

    const seg = head.createDiv({ cls: "th-segmented" });
    for (const [view, label] of VIEWS) {
      const b = seg.createEl("button", { text: label });
      b.addEventListener("click", () => this.cal?.changeView(view));
      this.viewButtons.set(view, b);
    }
  }

  private onDatesSet(view: ViewApi): void {
    this.titleEl.setText(formatTitle(view));
    for (const [v, b] of this.viewButtons) b.toggleClass("is-active", v === view.type);
  }

  // ---------- FullCalendar ----------

  private create(): Calendar {
    const timeFormat = { hour: "2-digit", minute: "2-digit", hour12: false } as const;
    return new Calendar(this.gridEl, {
      plugins: [dayGridPlugin, timeGridPlugin, interactionPlugin],
      locale: viLocale,
      initialView: "timeGridWeek",
      firstDay: this.getSettings().firstDayOfWeek,
      headerToolbar: false,
      height: "100%",
      nowIndicator: true,
      editable: true,
      selectable: true,
      selectMirror: true,
      dayMaxEvents: true,
      eventDisplay: "block",
      scrollTime: "07:00:00",
      slotDuration: "00:30:00",
      snapDuration: "00:15:00",
      eventTimeFormat: timeFormat,
      slotLabelFormat: timeFormat,

      datesSet: (arg) => this.onDatesSet(arg.view),
      dayHeaderContent: (arg) => {
        const wrap = document.createElement("div");
        wrap.className = "th-dayhead";
        wrap.createDiv({ cls: "th-dayhead-wd", text: WEEKDAY_SHORT[arg.date.getDay()] });
        if (arg.view.type !== "dayGridMonth") {
          const num = wrap.createDiv({ cls: "th-dayhead-num", text: String(arg.date.getDate()) });
          if (arg.isToday) num.addClass("is-today");
        }
        return { domNodes: [wrap] };
      },
      eventContent: (arg) => {
        const props = arg.event.extendedProps as { path: string; kind: EventKind; status: TaskStatus; priority: Priority };
        const wrap = document.createElement("div");
        wrap.className = "th-ev";
        const title = wrap.createDiv({ cls: "th-ev-title" });

        if (props.kind === "deadline") {
          setIcon(title.createSpan({ cls: "th-ev-deadline-icon", attr: { "aria-label": "Hạn chót" } }), "flag");
        } else {
          this.renderCheck(title, props.path, props.status);
        }
        if (props.priority === "urgent" || props.priority === "high") {
          title.createSpan({ cls: `th-ev-flag th-ev-flag-${props.priority}`, text: "!" });
        }
        title.createSpan({ text: arg.event.title });
        if (props.kind === "block" && arg.timeText) wrap.createDiv({ cls: "th-ev-time", text: arg.timeText });
        return { domNodes: [wrap] };
      },

      events: (_info, success) => success(this.buildEvents()),
      eventDrop: (arg) => void this.onMoved(arg),
      eventResize: (arg) => void this.onMoved(arg),
      eventClick: (arg) => this.h.onSelect(arg.event.extendedProps.path as string),
      eventDidMount: (info) => {
        const path = info.event.extendedProps.path as string;
        info.el.addEventListener("dblclick", () => this.h.onOpen(path));
        info.el.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          this.h.onContextMenu(e, path);
        });
      },
      select: (arg) => {
        const init: Schedule = arg.allDay
          ? { due: toDateStr(arg.start) }
          : { start: toDateTimeStr(arg.start), end: toDateTimeStr(arg.end) };
        this.cal?.unselect();
        this.h.onCreate(init);
      },
    });
  }

  /** Ô tròn trạng thái, bấm để đánh dấu xong / chưa làm. */
  private renderCheck(parent: HTMLElement, path: string, status: TaskStatus): void {
    const check = parent.createSpan({
      cls: `th-ev-check th-ev-check-${status}`,
      attr: { "aria-label": STATUS_LABEL[status], role: "checkbox", "aria-checked": String(status === "done") },
    });
    if (status === "done") setIcon(check, "check");
    // Chặn để bấm vào ô không bị hiểu là bấm sự kiện hoặc bắt đầu kéo.
    for (const type of ["mousedown", "touchstart", "pointerdown"] as const) {
      check.addEventListener(type, (e) => e.stopPropagation());
    }
    check.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.h.onToggleDone(path);
    });
  }

  private buildEvents(): EventInput[] {
    const minutes = this.getSettings().defaultEventMinutes;
    const today = todayStr();
    return this.getTasks().flatMap((t): EventInput[] => {
      const classNames = [
        `th-ev-status-${t.status}`,
        `th-ev-priority-${t.priority}`,
        ...(t.color ? [`th-color-${t.color}`] : []),
      ];
      const props = (kind: EventKind) => ({ path: t.file.path, kind, status: t.status, priority: t.priority });
      const events: EventInput[] = [];

      if (t.start) {
        events.push({
          id: `block:${t.file.path}`,
          title: t.title,
          start: t.start,
          end: t.end ?? addMinutes(t.start, minutes),
          allDay: false,
          classNames,
          extendedProps: props("block"),
        });
        if (t.due) {
          const overdue = t.due < today && t.status !== "done";
          events.push({
            id: `deadline:${t.file.path}`,
            title: t.title,
            start: t.due,
            allDay: true,
            durationEditable: false,
            classNames: [...classNames, "th-ev-deadline", ...(overdue ? ["is-overdue"] : [])],
            extendedProps: props("deadline"),
          });
        }
      } else if (t.due) {
        events.push({
          id: `due:${t.file.path}`,
          title: t.title,
          start: t.due,
          allDay: true,
          classNames,
          extendedProps: props("due"),
        });
      }
      return events;
    });
  }

  private async onMoved(arg: EventDropArg | EventResizeDoneArg): Promise<void> {
    const ev = arg.event;
    const { path, kind } = ev.extendedProps as { path: string; kind: EventKind };
    const task = this.store.getTask(path);
    if (!task || !ev.start) {
      arg.revert();
      return;
    }
    try {
      if (kind === "deadline") {
        // Nhãn hạn chỉ đổi ngày hạn; không cho kéo vào lưới giờ.
        if (!ev.allDay) {
          arg.revert();
          return;
        }
        await this.store.setSchedule(task, { due: toDateStr(ev.start) });
      } else if (ev.allDay) {
        // Kéo vào hàng "Cả ngày" → đổi hạn, bỏ khung giờ.
        await this.store.setSchedule(task, { due: toDateStr(ev.start), start: null, end: null });
      } else {
        // Kéo vào lưới giờ → đặt khung giờ làm, giữ nguyên hạn.
        const start = toDateTimeStr(ev.start);
        const end = ev.end ? toDateTimeStr(ev.end) : addMinutes(start, this.getSettings().defaultEventMinutes);
        await this.store.setSchedule(task, { start, end });
      }
    } catch (e) {
      console.error("[task-hub] không ghi được lịch", e);
      arg.revert();
    }
  }
}

/** Tiêu đề kiểu Google Calendar: "Tháng 12, 2026", "Tháng 11 – 12, 2026", "Thứ tư, 2 tháng 12, 2026". */
function formatTitle(view: ViewApi): string {
  const s = view.currentStart;
  const e = new Date(view.currentEnd.getTime() - 1);
  if (view.type === "timeGridDay") {
    return `${WEEKDAY_LONG[s.getDay()]}, ${s.getDate()} tháng ${s.getMonth() + 1}, ${s.getFullYear()}`;
  }
  if (s.getMonth() === e.getMonth()) return `Tháng ${s.getMonth() + 1}, ${s.getFullYear()}`;
  if (s.getFullYear() === e.getFullYear()) return `Tháng ${s.getMonth() + 1} – ${e.getMonth() + 1}, ${s.getFullYear()}`;
  return `Tháng ${s.getMonth() + 1}, ${s.getFullYear()} – Tháng ${e.getMonth() + 1}, ${e.getFullYear()}`;
}
