import { App, Events, Notice, Plugin, TFile, debounce, normalizePath } from "obsidian";
import { addDays, parseDate, parseDateTime, shortDate, toDateStr, toDateTimeStr, todayStr } from "./dates";
import { daysBetween, nextDue, parseRepeat } from "./recurrence";
import { readSection, writeSection } from "./sections";
import type { TaskHubSettings } from "./settings";
import { byDue } from "./sorting";
import {
  Checklist,
  LinkDirection,
  NewTaskInit,
  PRIORITIES,
  Priority,
  RelatedNote,
  Schedule,
  TASK_COLORS,
  Task,
  TaskColor,
  TaskStatus,
} from "./types";

export const RELATED_HEADING = "## Note liên quan";
export const DESCRIPTION_HEADING = "## Mô tả";

const STATUS_ALIASES: Record<string, TaskStatus> = {
  todo: "todo",
  "to-do": "todo",
  backlog: "todo",
  "chưa làm": "todo",
  "in-progress": "in-progress",
  "in progress": "in-progress",
  doing: "in-progress",
  "đang làm": "in-progress",
  done: "done",
  completed: "done",
  "đã xong": "done",
};

const STATUS_RANK: Record<TaskStatus, number> = { "in-progress": 0, todo: 1, done: 2 };

/**
 * Giữ danh sách task + note liên quan + task con, đọc từ metadataCache của Obsidian.
 * Phát sự kiện "changed" mỗi khi dữ liệu được tính lại.
 */
export class TaskStore extends Events {
  private tasks = new Map<string, Task>();
  private related = new Map<string, RelatedNote[]>();
  private children = new Map<string, Task[]>();

  /** Gom nhiều thay đổi liên tiếp thành một lần tính lại. */
  readonly scheduleRebuild = debounce(() => this.rebuild(), 150, true);

  constructor(
    private app: App,
    private getSettings: () => TaskHubSettings,
  ) {
    super();
  }

  registerListeners(plugin: Plugin): void {
    const { metadataCache, vault } = this.app;
    plugin.registerEvent(metadataCache.on("changed", () => this.scheduleRebuild()));
    plugin.registerEvent(metadataCache.on("resolved", () => this.scheduleRebuild()));
    plugin.registerEvent(vault.on("delete", () => this.scheduleRebuild()));
    plugin.registerEvent(vault.on("rename", () => this.scheduleRebuild()));
  }

  // ---------- Đọc ----------

  get folder(): string {
    return normalizePath(this.getSettings().tasksFolder || "Tasks");
  }

  get archiveFolder(): string {
    return normalizePath(`${this.folder}/${this.getSettings().archiveSubfolder || "Archive"}`);
  }

  /** Task đang hoạt động: nằm trong thư mục task nhưng không nằm trong thư mục lưu trữ. */
  isTaskFile(file: TFile): boolean {
    return (
      file.extension === "md" &&
      file.path.startsWith(this.folder + "/") &&
      !this.isArchivedFile(file)
    );
  }

  isArchivedFile(file: TFile): boolean {
    return file.extension === "md" && file.path.startsWith(this.archiveFolder + "/");
  }

  getTasks(): Task[] {
    return [...this.tasks.values()];
  }

  getTask(path: string): Task | undefined {
    return this.tasks.get(path);
  }

  getRelated(path: string): RelatedNote[] {
    return this.related.get(path) ?? [];
  }

  /** Task con: các task có `parent` trỏ tới task này. Đang làm → chưa làm → đã xong. */
  getChildren(path: string): Task[] {
    return this.children.get(path) ?? [];
  }

  /** Danh sách project đang có (để làm bộ lọc). */
  getProjects(): string[] {
    const set = new Set<string>();
    for (const t of this.tasks.values()) if (t.project) set.add(t.project);
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  rebuild(): void {
    this.tasks.clear();
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (this.isTaskFile(file)) this.tasks.set(file.path, this.parse(file));
    }
    this.buildRelated();
    this.buildChildren();
    this.trigger("changed");
  }

  private parse(file: TFile): Task {
    const cache = this.app.metadataCache.getFileCache(file);
    const fm = cache?.frontmatter ?? {};
    const status = STATUS_ALIASES[String(fm.status ?? "").trim().toLowerCase()] ?? "todo";
    const prRaw = String(fm.priority ?? "").trim().toLowerCase();
    const priority = (PRIORITIES.some((p) => p.id === prRaw) ? prRaw : "none") as Priority;

    let project: string | null = null;
    if (typeof fm.project === "string" && fm.project.trim()) {
      // "[[AI20K|Khoá AI]]" → "Khoá AI"; "[[AI20K]]" → "AI20K"
      project = fm.project.replace(/^\[\[|\]\]$/g, "").split("|").pop() ?? null;
    }

    const orderNum = typeof fm.order === "number" ? fm.order : Number(fm.order);
    const order = fm.order !== undefined && fm.order !== null && fm.order !== "" && Number.isFinite(orderNum) ? orderNum : null;

    let checklist: Checklist | null = null;
    const boxes = (cache?.listItems ?? []).filter((li) => li.task !== undefined);
    if (boxes.length > 0) {
      checklist = { done: boxes.filter((li) => li.task !== " ").length, total: boxes.length };
    }

    return {
      file,
      title: file.basename,
      status,
      priority,
      due: parseDate(fm.due),
      start: parseDateTime(fm.start),
      end: parseDateTime(fm.end),
      project,
      color: TASK_COLORS.find((c) => c.id === String(fm.color ?? "").trim().toLowerCase())?.id ?? null,
      completed: status === "done" ? (parseDate(fm.completed) ?? toDateStr(new Date(file.stat.mtime))) : null,
      order,
      parent: this.resolveLink(fm.parent, file),
      repeat: typeof fm.repeat === "string" && fm.repeat.trim() ? fm.repeat.trim() : null,
      checklist,
    };
  }

  /** "[[Tên note|alias]]" trong frontmatter → đường dẫn file mà link trỏ tới. */
  private resolveLink(v: unknown, from: TFile): string | null {
    if (typeof v !== "string") return null;
    const linkpath = v.trim().replace(/^\[\[|\]\]$/g, "").split("|")[0].split("#")[0].trim();
    if (!linkpath) return null;
    return this.app.metadataCache.getFirstLinkpathDest(linkpath, from.path)?.path ?? null;
  }

  /** Note liên quan = note mà task link tới + note link tới task (backlink). */
  private buildRelated(): void {
    this.related.clear();
    const byTask = new Map<string, Map<string, LinkDirection>>();
    const add = (taskPath: string, otherPath: string, dir: "out" | "in") => {
      if (taskPath === otherPath) return;
      let m = byTask.get(taskPath);
      if (!m) byTask.set(taskPath, (m = new Map()));
      const prev = m.get(otherPath);
      m.set(otherPath, prev && prev !== dir ? "both" : dir);
    };

    for (const [src, targets] of Object.entries(this.app.metadataCache.resolvedLinks)) {
      for (const target of Object.keys(targets)) {
        if (this.tasks.has(src)) add(src, target, "out");
        if (this.tasks.has(target)) add(target, src, "in");
      }
    }

    for (const [taskPath, m] of byTask) {
      const list: RelatedNote[] = [];
      for (const [path, direction] of m) {
        const f = this.app.vault.getAbstractFileByPath(path);
        if (f instanceof TFile && f.extension === "md") {
          list.push({ file: f, direction, isTask: this.tasks.has(path) });
        }
      }
      list.sort((a, b) => a.file.basename.localeCompare(b.file.basename));
      this.related.set(taskPath, list);
    }
  }

  private buildChildren(): void {
    this.children.clear();
    for (const t of this.tasks.values()) {
      if (!t.parent || t.parent === t.file.path || !this.tasks.has(t.parent)) continue;
      let list = this.children.get(t.parent);
      if (!list) this.children.set(t.parent, (list = []));
      list.push(t);
    }
    for (const list of this.children.values()) {
      list.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || byDue(a, b));
    }
  }

  // ---------- Ghi ----------
  // Sửa frontmatter qua processFrontMatter để không đụng phần nội dung note.

  /**
   * Chuyển sang "Đã xong" thì ghi ngày xong; chuyển ngược lại thì xoá.
   * Task có `repeat`: khi xong sẽ tạo note cho lần tiếp theo, quy tắc lặp chuyển sang note mới.
   */
  async setStatus(task: Task, status: TaskStatus): Promise<void> {
    let repeatMoved = false;
    if (status === "done" && task.status !== "done" && task.repeat) {
      const next = await this.createNextOccurrence(task);
      if (next) {
        repeatMoved = true;
        new Notice(`Task lặp lại: đã tạo lần tiếp theo, hạn ${shortDate(next)}`);
      } else {
        new Notice(`Không hiểu quy tắc lặp "${task.repeat}", chưa tạo lần tiếp theo.`);
      }
    }
    await this.app.fileManager.processFrontMatter(task.file, (fm) => {
      fm.status = status;
      if (status === "done") {
        if (!parseDate(fm.completed)) fm.completed = todayStr();
        if (repeatMoved) delete fm.repeat;
      } else {
        delete fm.completed;
      }
    });
  }

  /** Tạo note cho lần lặp tiếp theo; trả về hạn mới (YYYY-MM-DD) hoặc null nếu quy tắc không hợp lệ. */
  private async createNextOccurrence(task: Task): Promise<string | null> {
    const rule = parseRepeat(task.repeat);
    if (!rule) return null;
    const today = todayStr();
    const anchor = task.due ?? task.start?.slice(0, 10) ?? today;
    const next = nextDue(rule, anchor, today);
    const delta = daysBetween(anchor, next);
    const shift = (dt: string | null) => (dt ? `${addDays(dt.slice(0, 10), delta)}${dt.slice(10)}` : null);

    const base = task.title.replace(/\s+\d{4}-\d{2}-\d{2}$/, "");
    const folder = task.file.parent && task.file.parent.path !== "/" ? task.file.parent.path : this.folder;
    const path = this.uniquePath(folder, `${base} ${next}`, base);

    // Chép nguyên note (mô tả, note liên quan...), bỏ tick các ô checklist.
    const data = await this.app.vault.read(task.file);
    const file = await this.app.vault.create(path, data.replace(/^(\s*[-*+]\s+)\[[^\] ]\]/gm, "$1[ ]"));
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      fm.status = "todo";
      delete fm.completed;
      delete fm.order;
      if (task.due) fm.due = next;
      const start = shift(task.start);
      const end = shift(task.end);
      if (start) fm.start = start;
      if (end) fm.end = end;
      fm.created = toDateTimeStr(new Date()).replace("T", " ");
    });
    return next;
  }

  async setPriority(task: Task, priority: Priority): Promise<void> {
    await this.app.fileManager.processFrontMatter(task.file, (fm) => {
      fm.priority = priority;
    });
  }

  async setRepeat(task: Task, repeat: string | null): Promise<void> {
    await this.app.fileManager.processFrontMatter(task.file, (fm) => {
      if (repeat) fm.repeat = repeat;
      else delete fm.repeat;
    });
  }

  async setOrder(task: Task, order: number): Promise<void> {
    await this.app.fileManager.processFrontMatter(task.file, (fm) => {
      fm.order = Math.round(order * 1000) / 1000;
    });
  }

  /**
   * Thả task vào một cột. `columnPaths` = thứ tự các card trong cột sau khi thả (gồm task vừa kéo).
   * Sắp xếp thủ công: chỉ ghi `order` cho task vừa kéo (= trung bình của 2 card kề bên);
   * nếu card kề bên chưa có order hoặc hết chỗ chen thì đánh số lại cả cột.
   */
  async placeTask(task: Task, status: TaskStatus, columnPaths: string[], manual: boolean): Promise<void> {
    if (task.status !== status) await this.setStatus(task, status);
    if (!manual) return;
    const idx = columnPaths.indexOf(task.file.path);
    if (idx === -1) return;

    const orderAt = (i: number) => this.tasks.get(columnPaths[i])?.order ?? null;
    const hasPrev = idx > 0;
    const hasNext = idx < columnPaths.length - 1;
    const prev = hasPrev ? orderAt(idx - 1) : null;
    const next = hasNext ? orderAt(idx + 1) : null;

    let order: number | null = null;
    if (!hasPrev && !hasNext) order = task.order ?? 1000;
    else if (!hasPrev) order = next !== null ? next - 1000 : null;
    else if (!hasNext) order = prev !== null ? prev + 1000 : null;
    else if (prev !== null && next !== null && next - prev > 0.01) order = (prev + next) / 2;

    if (order !== null) {
      if (order !== task.order) await this.setOrder(task, order);
      return;
    }
    for (let i = 0; i < columnPaths.length; i++) {
      const t = this.tasks.get(columnPaths[i]);
      const o = (i + 1) * 1000;
      if (t && t.order !== o) await this.setOrder(t, o);
    }
  }

  async getDescription(task: Task): Promise<string> {
    return readSection(await this.app.vault.cachedRead(task.file), DESCRIPTION_HEADING);
  }

  async setDescription(task: Task, text: string): Promise<void> {
    await this.app.vault.process(task.file, (data) => writeSection(data, DESCRIPTION_HEADING, text));
  }

  async setColor(task: Task, color: TaskColor | null): Promise<void> {
    await this.app.fileManager.processFrontMatter(task.file, (fm) => {
      if (color) fm.color = color;
      else delete fm.color;
    });
  }

  async setSchedule(task: Task, s: Schedule): Promise<void> {
    await this.app.fileManager.processFrontMatter(task.file, (fm) => {
      for (const key of ["due", "start", "end"] as const) {
        if (!(key in s)) continue;
        const v = s[key];
        if (v) fm[key] = v;
        else delete fm[key];
      }
    });
  }

  async createTask(title: string, init: NewTaskInit = {}): Promise<TFile> {
    await this.ensureFolder(this.folder);
    const path = this.uniquePath(this.folder, title, "Task mới");
    const lines = ["---", `status: ${init.status ?? "todo"}`, "priority: none"];
    if (init.parent) {
      const link = this.app.metadataCache.fileToLinktext(init.parent, path, true);
      lines.push(`parent: "[[${link}]]"`);
    }
    if (init.due) lines.push(`due: ${init.due}`);
    if (init.start) lines.push(`start: ${init.start}`);
    if (init.end) lines.push(`end: ${init.end}`);
    if (init.repeat) lines.push(`repeat: ${init.repeat}`);
    lines.push(`created: ${toDateTimeStr(new Date()).replace("T", " ")}`, "---", "");
    lines.push(DESCRIPTION_HEADING, "", "", RELATED_HEADING, "");
    return this.app.vault.create(path, lines.join("\n"));
  }

  /** Thêm "- [[note]]" vào cuối mục "Note liên quan" của task (tạo mục nếu chưa có). */
  async linkNote(task: Task, note: TFile): Promise<void> {
    const link = this.app.fileManager.generateMarkdownLink(note, task.file.path);
    await this.app.vault.process(task.file, (data) => {
      if (data.includes(link)) return data;
      const lines = data.split("\n");
      const h = lines.findIndex((l) => l.trim() === RELATED_HEADING);
      if (h === -1) return `${data.replace(/\s*$/, "")}\n\n${RELATED_HEADING}\n- ${link}\n`;

      let insertAt = h + 1;
      for (let j = h + 1; j < lines.length && !/^#{1,2}\s/.test(lines[j]); j++) {
        if (lines[j].trim() !== "") insertAt = j + 1;
      }
      lines.splice(insertAt, 0, `- ${link}`);
      return lines.join("\n");
    });
  }

  async createNoteForTask(task: Task, title: string): Promise<TFile> {
    const folder = this.getSettings().newNotesFolder.trim();
    const normalized = folder ? normalizePath(folder) : "";
    if (normalized) await this.ensureFolder(normalized);
    const file = await this.app.vault.create(this.uniquePath(normalized, title, "Note mới"), "");
    await this.linkNote(task, file);
    return file;
  }

  /** Đổi tên qua fileManager để Obsidian tự sửa mọi link trỏ tới task. */
  async renameTask(task: Task, title: string): Promise<void> {
    if (title.trim() === task.title) return;
    const folder = task.file.parent?.path ?? this.folder;
    const path = this.uniquePath(folder === "/" ? "" : folder, title, task.title);
    await this.app.fileManager.renameFile(task.file, path);
  }

  /** Chuyển task vào thư mục lưu trữ. Obsidian tự sửa link nên note liên quan vẫn nối đúng. */
  async archiveTask(task: Task): Promise<void> {
    await this.ensureFolder(this.archiveFolder);
    await this.app.fileManager.renameFile(task.file, this.uniquePath(this.archiveFolder, task.title, task.title));
  }

  async unarchive(file: TFile): Promise<void> {
    await this.app.fileManager.renameFile(file, this.uniquePath(this.folder, file.basename, file.basename));
  }

  // ---------- Tiện ích ----------

  private async ensureFolder(folder: string): Promise<void> {
    if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
  }

  private uniquePath(folder: string, title: string, fallback: string): string {
    const safe = title.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim() || fallback;
    const prefix = folder ? `${folder}/` : "";
    let path = normalizePath(`${prefix}${safe}.md`);
    for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) {
      path = normalizePath(`${prefix}${safe} ${i}.md`);
    }
    return path;
  }
}
