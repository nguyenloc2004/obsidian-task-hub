import { App, Events, Plugin, TFile, debounce, normalizePath } from "obsidian";
import { parseDate, parseDateTime, toDateStr, toDateTimeStr, todayStr } from "./dates";
import { readSection, writeSection } from "./sections";
import type { TaskHubSettings } from "./settings";
import {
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

/**
 * Giữ danh sách task + note liên quan của từng task, đọc từ metadataCache của Obsidian.
 * Phát sự kiện "changed" mỗi khi dữ liệu được tính lại.
 */
export class TaskStore extends Events {
  private tasks = new Map<string, Task>();
  private related = new Map<string, RelatedNote[]>();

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

  rebuild(): void {
    this.tasks.clear();
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (this.isTaskFile(file)) this.tasks.set(file.path, this.parse(file));
    }
    this.buildRelated();
    this.trigger("changed");
  }

  private parse(file: TFile): Task {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const status = STATUS_ALIASES[String(fm.status ?? "").trim().toLowerCase()] ?? "todo";
    const prRaw = String(fm.priority ?? "").trim().toLowerCase();
    const priority = (PRIORITIES.some((p) => p.id === prRaw) ? prRaw : "none") as Priority;

    let project: string | null = null;
    if (typeof fm.project === "string" && fm.project.trim()) {
      // "[[AI20K|Khoá AI]]" → "Khoá AI"; "[[AI20K]]" → "AI20K"
      project = fm.project.replace(/^\[\[|\]\]$/g, "").split("|").pop() ?? null;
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
    };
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

  // ---------- Ghi ----------
  // Sửa frontmatter qua processFrontMatter để không đụng phần nội dung note.

  /** Chuyển sang "Đã xong" thì ghi ngày xong; chuyển ngược lại thì xoá. */
  async setStatus(task: Task, status: TaskStatus): Promise<void> {
    await this.app.fileManager.processFrontMatter(task.file, (fm) => {
      fm.status = status;
      if (status === "done") {
        if (!parseDate(fm.completed)) fm.completed = todayStr();
      } else {
        delete fm.completed;
      }
    });
  }

  async setPriority(task: Task, priority: Priority): Promise<void> {
    await this.app.fileManager.processFrontMatter(task.file, (fm) => {
      fm.priority = priority;
    });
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
    if (init.due) lines.push(`due: ${init.due}`);
    if (init.start) lines.push(`start: ${init.start}`);
    if (init.end) lines.push(`end: ${init.end}`);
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
