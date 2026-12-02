import { App, FuzzySuggestModal, Modal, Setting, TFile } from "obsidian";

/** Hộp nhập một dòng chữ (tên task, tên note). */
export class TextPromptModal extends Modal {
  private value: string;

  constructor(
    app: App,
    private heading: string,
    private placeholder: string,
    private onSubmit: (value: string) => void,
    private opts: { initial?: string; submitText?: string } = {},
  ) {
    super(app);
    this.value = opts.initial ?? "";
  }

  onOpen(): void {
    this.titleEl.setText(this.heading);
    const input = this.contentEl.createEl("input", {
      type: "text",
      placeholder: this.placeholder,
      cls: "th-prompt-input",
    });
    input.value = this.value;
    input.addEventListener("input", () => (this.value = input.value));
    input.addEventListener("keydown", (e) => {
      // isComposing: đang gõ dấu tiếng Việt (Telex/VNI) thì Enter chưa phải là submit.
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        this.submit();
      }
    });
    new Setting(this.contentEl).addButton((b) =>
      b.setButtonText(this.opts.submitText ?? "Tạo").setCta().onClick(() => this.submit()),
    );
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private submit(): void {
    const v = this.value.trim();
    if (!v) return;
    this.close();
    this.onSubmit(v);
  }
}

/** Hộp xác nhận (ví dụ trước khi xoá). */
export class ConfirmModal extends Modal {
  constructor(
    app: App,
    private heading: string,
    private message: string,
    private confirmText: string,
    private onConfirm: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.heading);
    this.contentEl.createEl("p", { text: this.message });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("Huỷ").onClick(() => this.close()))
      .addButton((b) =>
        b
          .setButtonText(this.confirmText)
          .setWarning()
          .onClick(() => {
            this.close();
            this.onConfirm();
          }),
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Chọn một note có sẵn trong vault (tìm mờ theo đường dẫn). */
export class NoteSuggestModal extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private exclude: (file: TFile) => boolean,
    private onPick: (file: TFile) => void,
  ) {
    super(app);
    this.setPlaceholder("Chọn note để gắn vào task...");
  }

  getItems(): TFile[] {
    return this.app.vault.getMarkdownFiles().filter((f) => !this.exclude(f));
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    this.onPick(file);
  }
}
