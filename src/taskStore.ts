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

/** ID ngắn, ngẫu nhiên (12 ký tự hex, ~48 bit): đủ để không trùng trong một vault. */
export function newTaskId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/**
 * Giữ danh sách task + chỉ mục link + task con, đọc từ metadataCache của Obsidian.
 *
 * Cập nhật **tăng dần**: khi một file đổi, chỉ đọc lại đúng file đó.
 * - File task đổi nội dung → parse lại task đó.
 * - File bất kỳ đổi link → cập nhật chỉ mục backlink; chỉ báo "changed" nếu link đó dính tới một task.
 * Sửa một note không liên quan tới task thì board / lịch không phải vẽ lại.
 * Chỉ tính lại toàn bộ khi mở vault hoặc đổi cài đặt.
 */
export class TaskStore extends Events {
  /** path → task */
  private tasks = new Map<string, Task>();
  /** id → path */
  private byId = new Map<string, string>();
  /** target → các file link tới nó (cho cả vault, để biết note nào link tới task). */
  private backlinks = new Map<string, Set<string>>();
  /** src → các file nó link tới (lần gần nhất), để gỡ backlink cũ khi link thay đổi. */
  private outTargets = new Map<string, Set<string>>();
  private children = new Map<string, Task[]>();
  /** File đang được ghi id, tránh ghi hai lần. */
  private assigningIds = new Set<string>();
  private resolvedOnce = false;

  /** Gom nhiều thay đổi liên tiếp thành một lần vẽ lại. */
  private readonly emitChanged = debounce(() => this.trigger("changed"), 80, true);

  /** Tính lại toàn bộ (dùng khi đổi cài đặt). */
  readonly scheduleRebuild = debounce(() => this.rebuild(), 150, true);

  constructor(
    private app: App,
    private getSettings: () => TaskHubSettings,
  ) {
    super();
  }

  registerListeners(plugin: Plugin): void {
    const { metadataCache, vault } = this.app;
    plugin.registerEvent(metadataCache.on("changed", (file) => this.onFileChanged(file)));
    plugin.registerEvent(metadataCache.on("resolve", (file) => this.onFileResolved(file)));
    // Lần đầu Obsidian index xong toàn bộ link → tính lại đủ một lần.
    plugin.registerEvent(
      metadataCache.on("resolved", () => {
        if (this.resolvedOnce) return;
        this.resolvedOnce = true;
        this.rebuild();
      }),
    );
    plugin.registerEvent(vault.on("delete", (f) => f instanceof TFile && this.onFileDeleted(f)));
    plugin.registerEvent(vault.on("rename", (f, oldPath) => f instanceof TFile && this.onFileRenamed(f, oldPath)));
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

  getFile(path: string): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(path);
    return f instanceof TFile ? f : null;
  }

  getTaskById(id: string): Task | undefined {
    const path = this.byId.get(id);
    return path ? this.tasks.get(path) : undefined;
  }

  /** Note liên quan = note mà task link tới + note link tới task (backlink). Tính khi cần, rất rẻ. */
  getRelated(path: string): RelatedNote[] {
    const dirs = new Map<string, LinkDirection>();
    for (const target of Object.keys(this.app.metadataCache.resolvedLinks[path] ?? {})) dirs.set(target, "out");
    for (const src of this.backlinks.get(path) ?? []) dirs.set(src, dirs.has(src) ? "both" : "in");
    dirs.delete(path);

    const list: RelatedNote[] = [];
    for (const [p, direction] of dirs) {
      const f = this.app.vault.getAbstractFileByPath(p);
      if (f instanceof TFile && f.extension === "md") list.push({ file: f, direction, isTask: this.tasks.has(p) });
    }
    return list.sort((a, b) => a.file.basename.localeCompare(b.file.basename));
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

  /** Tính lại toàn bộ: danh sách task + chỉ mục link. */
  rebuild(): void {
    this.tasks.clear();
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (this.isTaskFile(file)) this.tasks.set(file.path, this.parse(file));
    }
    this.backlinks.clear();
    this.outTargets.clear();
    for (const [src, targets] of Object.entries(this.app.metadataCache.resolvedLinks)) {
      const set = new Set(Object.keys(targets));
      this.outTargets.set(src, set);
      for (const t of set) this.addBacklink(t, src);
    }
    this.recomputeDerived();
    this.trigger("changed");
    void this.ensureIds();
  }

  // ---------- Cập nhật tăng dần ----------

  private onFileChanged(file: TFile): void {
    if (!this.isTaskFile(file)) return; // note thường: chỉ link mới quan trọng, xử lý ở onFileResolved
    this.tasks.set(file.path, this.parse(file));
    this.recomputeDerived();
    this.emitChanged();
    void this.ensureIds();
  }

  private onFileResolved(file: TFile): void {
    const prev = this.outTargets.get(file.path) ?? new Set<string>();
    const next = new Set(Object.keys(this.app.metadataCache.resolvedLinks[file.path] ?? {}));
    if (sameSet(prev, next)) return;
    for (const t of prev) if (!next.has(t)) this.backlinks.get(t)?.delete(file.path);
    for (const t of next) if (!prev.has(t)) this.addBacklink(t, file.path);
    this.outTargets.set(file.path, next);

    const touchesTask = this.tasks.has(file.path) || [...prev, ...next].some((t) => this.tasks.has(t));
    if (touchesTask) this.emitChanged();
  }

  private onFileDeleted(file: TFile): void {
    const wasTask = this.tasks.delete(file.path);
    const targets = this.outTargets.get(file.path) ?? new Set<string>();
    for (const t of targets) this.backlinks.get(t)?.delete(file.path);
    this.outTargets.delete(file.path);
    if (wasTask) this.recomputeDerived();
    if (wasTask || [...targets].some((t) => this.tasks.has(t))) this.emitChanged();
  }

  private onFileRenamed(file: TFile, oldPath: string): void {
    // Đổi khoá trong chỉ mục link: file này với vai trò nguồn...
    const targets = this.outTargets.get(oldPath);
    if (targets) {
      this.outTargets.delete(oldPath);
      this.outTargets.set(file.path, targets);
      for (const t of targets) {
        const set = this.backlinks.get(t);
        if (set?.delete(oldPath)) set.add(file.path);
      }
    }
    // ...và với vai trò đích.
    const sources = this.backlinks.get(oldPath);
    if (sources) {
      this.backlinks.delete(oldPath);
      this.backlinks.set(file.path, sources);
      for (const src of sources) {
        const set = this.outTargets.get(src);
        if (set?.delete(oldPath)) set.add(file.path);
      }
    }

    const wasTask = this.tasks.delete(oldPath);
    const isTask = this.isTaskFile(file); // chuyển vào Archive → không còn là task
    if (isTask) this.tasks.set(file.path, this.parse(file));
    if (wasTask || isTask) {
      this.recomputeDerived();
      this.emitChanged();
    }
  }

  private addBacklink(target: string, src: string): void {
    let set = this.backlinks.get(target);
    if (!set) this.backlinks.set(target, (set = new Set()));
    set.add(src);
  }

  /** Chỉ mục id và task con: tính từ danh sách task, rẻ nên tính lại mỗi lần. */
  private recomputeDerived(): void {
    this.byId.clear();
    for (const t of this.tasks.values()) if (t.id && !this.byId.has(t.id)) this.byId.set(t.id, t.file.path);
    this.buildChildren();
  }

  /**
   * Gán `id` cho task chưa có, hoặc bị trùng id (ví dụ copy note task bằng tay).
   * Khi trùng, task tạo trước giữ id, task sau nhận id mới.
   */
  private async ensureIds(): Promise<void> {
    const owner = new Map<string, Task>();
    const needId: Task[] = [];
    const byAge = [...this.tasks.values()].sort((a, b) => a.file.stat.ctime - b.file.stat.ctime);
    for (const t of byAge) {
      if (!t.id || owner.has(t.id)) needId.push(t);
      else owner.set(t.id, t);
    }
    for (const t of needId) {
      if (this.assigningIds.has(t.file.path)) continue;
      this.assigningIds.add(t.file.path);
      try {
        await this.app.fileManager.processFrontMatter(t.file, (fm) => {
          fm.id = newTaskId();
        });
      } catch (e) {
        console.error("[task-hub] không ghi được id", t.file.path, e);
      } finally {
        this.assigningIds.delete(t.file.path);
      }
    }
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

    const rawId = typeof fm.id === "number" ? String(fm.id) : fm.id;
    return {
      id: typeof rawId === "string" && rawId.trim() ? rawId.trim() : null,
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
    const copy = data
      .replace(/^id:.*\r?\n/m, "") // bỏ id cũ để không có 2 task trùng id; id mới được ghi ngay dưới
      .replace(/^(\s*[-*+]\s+)\[[^\] ]\]/gm, "$1[ ]");
    const file = await this.app.vault.create(path, copy);
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      fm.id = newTaskId(); // lần lặp mới là task mới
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
    const lines = ["---", `id: ${newTaskId()}`, `status: ${init.status ?? "todo"}`, "priority: none"];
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
