import { App, PluginSettingTab, Setting } from "obsidian";
import type TaskHubPlugin from "./main";

export interface TaskHubSettings {
  /** Mỗi note trong thư mục này là một task. */
  tasksFolder: string;
  /** Nơi tạo note khi bấm "Tạo note mới" trong task. Rỗng = thư mục gốc vault. */
  newNotesFolder: string;
  /** 0 = Chủ nhật, 1 = Thứ 2. */
  firstDayOfWeek: number;
  defaultMode: "board" | "calendar";
  /** Thời lượng khi task có start mà không có end. */
  defaultEventMinutes: number;
  /** Cột "Đã xong" chỉ hiện task xong trong N ngày gần nhất. */
  doneVisibleDays: number;
  /** Thư mục con (trong thư mục task) chứa task đã lưu trữ. */
  archiveSubfolder: string;
  /** Thư mục không hiện note trên lịch, cách nhau bằng dấu phẩy (thư mục task luôn bị loại). */
  noteExcludeFolders: string;
}

export const DEFAULT_SETTINGS: TaskHubSettings = {
  tasksFolder: "Tasks",
  newNotesFolder: "",
  firstDayOfWeek: 1,
  defaultMode: "board",
  defaultEventMinutes: 60,
  doneVisibleDays: 7,
  archiveSubfolder: "Archive",
  noteExcludeFolders: "Template",
};

export class TaskHubSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: TaskHubPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    const s = this.plugin.settings;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Thư mục task")
      .setDesc("Mỗi note trong thư mục này là một task.")
      .addText((t) =>
        t.setPlaceholder("Tasks").setValue(s.tasksFolder).onChange(async (v) => {
          s.tasksFolder = v.trim() || "Tasks";
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Thư mục cho note mới")
      .setDesc("Nơi tạo note khi bấm \"Tạo note mới\" trong một task. Để trống = thư mục gốc.")
      .addText((t) =>
        t.setPlaceholder("(gốc vault)").setValue(s.newNotesFolder).onChange(async (v) => {
          s.newNotesFolder = v.trim();
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl).setName("Ngày đầu tuần").addDropdown((d) =>
      d
        .addOption("1", "Thứ 2")
        .addOption("0", "Chủ nhật")
        .setValue(String(s.firstDayOfWeek))
        .onChange(async (v) => {
          s.firstDayOfWeek = Number(v);
          await this.plugin.saveSettings();
        }),
    );

    new Setting(containerEl).setName("Chế độ xem mặc định").addDropdown((d) =>
      d
        .addOption("board", "Board")
        .addOption("calendar", "Lịch")
        .setValue(s.defaultMode)
        .onChange(async (v) => {
          s.defaultMode = v === "calendar" ? "calendar" : "board";
          await this.plugin.saveSettings();
        }),
    );

    new Setting(containerEl)
      .setName("Thời lượng mặc định (phút)")
      .setDesc("Dùng khi task có giờ bắt đầu nhưng không có giờ kết thúc.")
      .addText((t) =>
        t.setValue(String(s.defaultEventMinutes)).onChange(async (v) => {
          const n = parseInt(v, 10);
          if (n > 0) {
            s.defaultEventMinutes = n;
            await this.plugin.saveSettings();
          }
        }),
      );

    new Setting(containerEl)
      .setName("Hiện task đã xong trong (ngày)")
      .setDesc("Cột \"Đã xong\" chỉ hiện task xong trong số ngày gần nhất này. Task cũ hơn được ẩn, không bị xoá.")
      .addText((t) =>
        t.setValue(String(s.doneVisibleDays)).onChange(async (v) => {
          const n = parseInt(v, 10);
          if (n >= 0) {
            s.doneVisibleDays = n;
            await this.plugin.saveSettings();
          }
        }),
      );

    new Setting(containerEl)
      .setName("Thư mục lưu trữ")
      .setDesc("Thư mục con trong thư mục task. Task lưu trữ không hiện trên board và lịch.")
      .addText((t) =>
        t.setPlaceholder("Archive").setValue(s.archiveSubfolder).onChange(async (v) => {
          s.archiveSubfolder = v.trim() || "Archive";
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Không hiện note trên lịch từ các thư mục")
      .setDesc("Cách nhau bằng dấu phẩy, ví dụ: Template, QuickNote. Thư mục task luôn bị loại. Note không có property created không hiện.")
      .addText((t) =>
        t.setPlaceholder("Template").setValue(s.noteExcludeFolders).onChange(async (v) => {
          s.noteExcludeFolders = v;
          await this.plugin.saveSettings();
        }),
      );
  }
}
