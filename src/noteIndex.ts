import { App, Events, Plugin, TFile, debounce, normalizePath } from "obsidian";

/** Một note thường (không phải task) có property `created`. */
export interface NoteRef {
  file: TFile;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm, null nếu `created` chỉ có ngày. */
  time: string | null;
}

const CREATED_RE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/;

/**
 * Chỉ mục "ngày → các note tạo trong ngày đó", đọc từ property `created`.
 * Note không có `created` bị bỏ qua (ngày tạo file của hệ điều hành không đáng tin sau khi git clone / sync).
 * Cập nhật tăng dần: note đổi thì chỉ đọc lại note đó. Phát "changed" khi có note thêm / bớt / đổi ngày giờ / đổi tên.
 */
export class NoteIndex extends Events {
  private byPath = new Map<string, NoteRef>();
  private byDate = new Map<string, Map<string, NoteRef>>();
  private readonly emitChanged = debounce(() => this.trigger("changed"), 120, true);

  constructor(
    private app: App,
    /** File bị loại (thư mục task, Template, thư mục người dùng loại...). */
    private isExcluded: (file: TFile) => boolean,
  ) {
    super();
  }

  registerListeners(plugin: Plugin): void {
    const { metadataCache, vault } = this.app;
    plugin.registerEvent(metadataCache.on("changed", (file) => this.update(file)));
    plugin.registerEvent(vault.on("delete", (f) => f instanceof TFile && this.remove(f.path, true)));
    plugin.registerEvent(
      vault.on("rename", (f, oldPath) => {
        if (!(f instanceof TFile)) return;
        const had = this.remove(oldPath, false);
        const has = this.update(f, false);
        if (had || has) this.emitChanged();
      }),
    );
  }

  rebuild(): void {
    this.byPath.clear();
    this.byDate.clear();
    for (const file of this.app.vault.getMarkdownFiles()) this.update(file, false);
    this.trigger("changed");
  }

  /** Note có `created` trong [start, endExclusive), sắp theo ngày giờ. */
  between(start: string, endExclusive: string): NoteRef[] {
    const out: NoteRef[] = [];
    for (const [date, notes] of this.byDate) {
      if (date >= start && date < endExclusive) out.push(...notes.values());
    }
    return out.sort((a, b) => `${a.date}${a.time ?? ""}`.localeCompare(`${b.date}${b.time ?? ""}`));
  }

  // ---------- Cập nhật ----------

  /** Đọc lại một file; trả về true nếu file này đang / vừa nằm trong chỉ mục. */
  private update(file: TFile, emit = true): boolean {
    const next = this.parse(file);
    const prev = this.byPath.get(file.path);
    if (!next) {
      if (prev) this.remove(file.path, emit);
      return !!prev;
    }
    if (prev && prev.date === next.date && prev.time === next.time && prev.file.basename === file.basename) {
      return true; // không có gì đổi → không vẽ lại lịch
    }
    if (prev) this.byDate.get(prev.date)?.delete(file.path);
    this.byPath.set(file.path, next);
    let day = this.byDate.get(next.date);
    if (!day) this.byDate.set(next.date, (day = new Map()));
    day.set(file.path, next);
    if (emit) this.emitChanged();
    return true;
  }

  private remove(path: string, emit: boolean): boolean {
    const prev = this.byPath.get(path);
    if (!prev) return false;
    this.byPath.delete(path);
    const day = this.byDate.get(prev.date);
    day?.delete(path);
    if (day && day.size === 0) this.byDate.delete(prev.date);
    if (emit) this.emitChanged();
    return true;
  }

  private parse(file: TFile): NoteRef | null {
    if (file.extension !== "md" || this.isExcluded(file)) return null;
    const created = this.app.metadataCache.getFileCache(file)?.frontmatter?.created;
    const m = typeof created === "string" ? created.trim().match(CREATED_RE) : null;
    return m ? { file, date: m[1], time: m[2] ?? null } : null;
  }
}

/** "Template, QuickNote/Cũ" → ["Template", "QuickNote/Cũ"] */
export function parseFolderList(v: string): string[] {
  return v
    .split(",")
    .map((s) => normalizePath(s.trim()))
    .filter((s) => s && s !== "/");
}
