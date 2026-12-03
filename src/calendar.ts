import { Calendar, EventDropArg, EventInput, ViewApi } from "@fullcalendar/core";
import viLocale from "@fullcalendar/core/locales/vi";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin, { EventResizeDoneArg } from "@fullcalendar/interaction";
import timeGridPlugin from "@fullcalendar/timegrid";
import { Menu, TFile, setIcon } from "obsidian";
import { WEEKDAY_LONG, WEEKDAY_SHORT, addMinutes, toDateStr, toDateTimeStr, todayStr } from "./dates";
import type { NoteRef } from "./noteIndex";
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
  /** Note thường tạo trong khoảng [start, endExclusive). */
  getNotes(start: string, endExclusive: string): NoteRef[];
  getNotesMode(): NotesMode;
  onNotesModeChange(mode: NotesMode): void;
  onOpenNote(file: TFile, evt: MouseEvent): void;
  onHoverNote(evt: MouseEvent, el: HTMLElement, file: TFile): void;
}

/** Cách hiện note trên lịch: ẩn / gọn (1 nhãn "📝 n" mỗi ngày) / chi tiết (từng note đúng giờ tạo). */
export type NotesMode = "off" | "compact" | "detailed";
const NOTES_MODES: [NotesMode, string, string][] = [
  ["off", "Ẩn note", "eye-off"],
  ["compact", "Note: gọn", "file-text"],
  ["detailed", "Note: chi tiết", "files"],
];
const NOTE_MINUTES = 15;

/**
 * Mỗi task sinh ra 1–2 sự kiện:
 * - "block": khung giờ làm (start/end) trên lưới giờ.
 * - "due": task chỉ có hạn → nằm ở hàng "Cả ngày".
 * - "deadline": task có cả khung giờ lẫn hạn → thêm nhãn ⚑ ở hàng "Cả ngày" của ngày hạn.
 */
type EventKind = "block" | "due" | "deadline" | "note" | "notes";

interface EventProps {
  kind: EventKind;
  /** Thứ tự trong cùng ô: nhãn note gọn → task → note chi tiết. */
  order: number;
  path?: string;
  date?: string;
  status?: TaskStatus;
  priority?: Priority;
}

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
  private notesButtons = new Map<NotesMode, HTMLElement>();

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
      this.syncNotesModeUi();
      return;
    }
    this.syncNotesModeUi();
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

    const notesSeg = head.createDiv({ cls: "th-segmented th-notes-mode" });
    for (const [mode, label, icon] of NOTES_MODES) {
      const b = notesSeg.createEl("button", { attr: { "aria-label": label } });
      setIcon(b, icon);
      b.addEventListener("click", () => this.h.onNotesModeChange(mode));
      this.notesButtons.set(mode, b);
    }

    const seg = head.createDiv({ cls: "th-segmented" });
    for (const [view, label] of VIEWS) {
      const b = seg.createEl("button", { text: label });
      b.addEventListener("click", () => this.cal?.changeView(view));
      this.viewButtons.set(view, b);
    }
  }

  private syncNotesModeUi(): void {
    const mode = this.h.getNotesMode();
    for (const [m, b] of this.notesButtons) b.toggleClass("is-active", m === mode);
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
      eventOrder: "order,start,-duration,allDay,title",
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
        const props = arg.event.extendedProps as EventProps;
        const wrap = document.createElement("div");
        wrap.className = "th-ev";
        const title = wrap.createDiv({ cls: "th-ev-title" });

        if (props.kind === "note" || props.kind === "notes") {
          setIcon(title.createSpan({ cls: "th-ev-note-icon" }), "file-text");
          title.createSpan({ text: arg.event.title });
          return { domNodes: [wrap] };
        }
        if (props.kind === "deadline") {
          setIcon(title.createSpan({ cls: "th-ev-deadline-icon", attr: { "aria-label": "Hạn chót" } }), "flag");
        } else {
          this.renderCheck(title, props.path ?? "", props.status ?? "todo");
        }
        if (props.priority === "urgent" || props.priority === "high") {
          title.createSpan({ cls: `th-ev-flag th-ev-flag-${props.priority}`, text: "!" });
        }
        title.createSpan({ text: arg.event.title });
        if (props.kind === "block" && arg.timeText) wrap.createDiv({ cls: "th-ev-time", text: arg.timeText });
        return { domNodes: [wrap] };
      },

      events: (info, success) =>
        success([...this.buildEvents(), ...this.buildNoteEvents(toDateStr(info.start), toDateStr(info.end))]),
      eventDrop: (arg) => void this.onMoved(arg),
      eventResize: (arg) => void this.onMoved(arg),
      eventClick: (arg) => {
        const props = arg.event.extendedProps as EventProps;
        if (props.kind === "notes") this.showNotesMenu(arg.jsEvent, props.date ?? "");
        else if (props.kind === "note") this.openNote(props.path ?? "", arg.jsEvent);
        else this.h.onSelect(props.path ?? "");
      },
      eventDidMount: (info) => {
        const props = info.event.extendedProps as EventProps;
        if (props.kind === "note") {
          info.el.addEventListener("mouseover", (e) => {
            const f = this.fileOf(props.path ?? "");
            if (f) this.h.onHoverNote(e, info.el, f);
          });
          return;
        }
        if (props.kind === "notes") return;
        const path = props.path ?? "";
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
      const props = (kind: EventKind): EventProps => ({
        kind,
        order: 1,
        path: t.file.path,
        status: t.status,
        priority: t.priority,
      });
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

  // ---------- Note thường ----------

  private buildNoteEvents(start: string, endExclusive: string): EventInput[] {
    const mode = this.h.getNotesMode();
    if (mode === "off") return [];
    const notes = this.h.getNotes(start, endExclusive);

    if (mode === "compact") {
      const byDate = new Map<string, number>();
      for (const n of notes) byDate.set(n.date, (byDate.get(n.date) ?? 0) + 1);
      return [...byDate].map(([date, count]): EventInput => ({
        id: `notes:${date}`,
        title: `${count} note`,
        start: date,
        allDay: true,
        editable: false,
        classNames: ["th-note-group"],
        extendedProps: { kind: "notes", order: 0, date } satisfies EventProps,
      }));
    }

    return notes.map((n): EventInput => {
      const base = {
        id: `note:${n.file.path}`,
        title: n.file.basename,
        editable: false,
        classNames: ["th-note-ev"],
        extendedProps: { kind: "note", order: 2, path: n.file.path } satisfies EventProps,
      };
      if (!n.time) return { ...base, start: n.date, allDay: true };
      const start = `${n.date}T${n.time}`;
      return { ...base, start, end: addMinutes(start, NOTE_MINUTES), allDay: false };
    });
  }

  /** Bấm nhãn "📝 n note": danh sách note của ngày đó. */
  private showNotesMenu(evt: MouseEvent, date: string): void {
    const notes = this.h.getNotes(date, nextDay(date));
    const menu = new Menu();
    for (const n of notes) {
      menu.addItem((i) =>
        i
          .setTitle(`${n.time ?? "--:--"}  ${n.file.basename}`)
          .setIcon("file-text")
          .onClick((e) => this.h.onOpenNote(n.file, e instanceof MouseEvent ? e : evt)),
      );
    }
    menu.showAtMouseEvent(evt);
  }

  private openNote(path: string, evt: MouseEvent): void {
    const f = this.fileOf(path);
    if (f) this.h.onOpenNote(f, evt);
  }

  private fileOf(path: string): TFile | null {
    const f = this.store.getFile(path);
    return f instanceof TFile ? f : null;
  }

  private async onMoved(arg: EventDropArg | EventResizeDoneArg): Promise<void> {
    const ev = arg.event;
    const { path = "", kind } = ev.extendedProps as EventProps;
    if (kind === "note" || kind === "notes") {
      arg.revert();
      return;
    }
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

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00`);
  d.setDate(d.getDate() + 1);
  return toDateStr(d);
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
