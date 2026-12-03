import { Plugin, WorkspaceLeaf } from "obsidian";
import { TextPromptModal } from "./modals";
import { NoteIndex, parseFolderList } from "./noteIndex";
import { DEFAULT_SETTINGS, TaskHubSettingTab, TaskHubSettings } from "./settings";
import { TaskStore } from "./taskStore";
import { TaskHubView, VIEW_TYPE_TASK_HUB } from "./view";

export default class TaskHubPlugin extends Plugin {
  settings: TaskHubSettings = { ...DEFAULT_SETTINGS };
  store!: TaskStore;
  notes!: NoteIndex;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.store = new TaskStore(this.app, () => this.settings);
    this.notes = new NoteIndex(this.app, (file) => {
      if (file.path.startsWith(this.store.folder + "/")) return true; // task + task lưu trữ
      return parseFolderList(this.settings.noteExcludeFolders).some((f) => file.path.startsWith(f + "/"));
    });
    // Rê chuột lên note trên lịch → xem trước nội dung (như hover link trong note).
    this.registerHoverLinkSource(VIEW_TYPE_TASK_HUB, { display: "Task Hub", defaultMod: false });

    this.registerView(VIEW_TYPE_TASK_HUB, (leaf) => new TaskHubView(leaf, this));
    this.addRibbonIcon("calendar-check", "Mở Task Hub", () => void this.activateView());
    this.addCommand({ id: "open", name: "Mở Task Hub", callback: () => void this.activateView() });
    this.addCommand({
      id: "new-task",
      name: "Tạo task mới",
      callback: () =>
        new TextPromptModal(this.app, "Task mới", "Tên task...", async (title) => {
          const file = await this.store.createTask(title);
          await this.app.workspace.getLeaf("tab").openFile(file);
        }).open(),
    });
    this.addCommand({
      id: "unarchive-active",
      name: "Khôi phục task đang mở từ lưu trữ",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || !this.store.isArchivedFile(file)) return false;
        if (!checking) void this.store.unarchive(file);
        return true;
      },
    });
    this.addSettingTab(new TaskHubSettingTab(this.app, this));

    // Chờ Obsidian index xong vault rồi mới đọc task.
    this.app.workspace.onLayoutReady(() => {
      this.store.registerListeners(this);
      this.store.rebuild();
      this.notes.registerListeners(this);
      this.notes.rebuild();
    });
  }

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_TASK_HUB)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE_TASK_HUB, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  async loadSettings(): Promise<void> {
    this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<TaskHubSettings>) };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.store?.scheduleRebuild();
    this.notes?.rebuild();
  }
}
