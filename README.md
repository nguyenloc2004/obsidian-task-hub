# Task Hub (Obsidian plugin)

Quản lý task ngay trong vault: **board kiểu Linear** (Chưa làm / Đang làm / Đã xong) + **lịch kiểu Google Calendar** (ngày / tuần / tháng), kéo thả được. Mỗi task là một note, và mỗi task hiện các **note liên quan** (note nghiên cứu, note ghi chú...).

## Luồng hoạt động

1. **Đọc task**: Plugin lấy mọi note trong thư mục `Tasks/` (đổi được trong Settings) từ `metadataCache` (dữ liệu Obsidian đã index sẵn).
2. **Tìm note liên quan**: Với mỗi task, gom các note mà task link tới **và** các note link tới task (backlink).
3. **Hiển thị**: Board nhóm task theo `status`; lịch đặt task theo `start`/`end` (khối giờ) hoặc `due` (hàng cả ngày).
4. **Kéo thả**: Kéo card sang cột khác → đổi `status`. Kéo / kéo dãn sự kiện trên lịch → đổi `due` / `start` / `end`. Mọi thay đổi ghi thẳng vào frontmatter của note task.
5. **Tự cập nhật**: Sửa note bằng tay thì board và lịch cũng tự cập nhật.

## Định dạng một task

`Tasks/Làm bài Day 18.md`
```markdown
---
status: in-progress        # todo | in-progress | done
priority: high             # urgent | high | medium | low | none
due: 2026-12-05            # hạn chót → hiện ở hàng "cả ngày"
start: 2026-12-04T14:00    # (tuỳ chọn) khung giờ làm → khối trên lưới giờ
end: 2026-12-04T16:00
project: "[[AI20K]]"
color: blue                 # (tuỳ chọn) red | orange | yellow | green | cyan | blue | purple | pink
completed: 2026-12-06       # plugin tự ghi khi chuyển sang done, tự xoá khi chuyển ngược lại
created: 2026-12-02 16:30
---

## Mô tả
Đề xuất cách dùng lô synthetic L-5000.

## Note liên quan
- [[Domain Gap]]
- [[Data Augmentation]]
```

Note liên quan = link trong task **hoặc** note nào có link tới task. Cả hai chiều đều hiện trong panel chi tiết.

## Task đã xong: ẩn, lưu trữ, không cần xoá

- Cột "Đã xong" chỉ hiện task xong trong **7 ngày** gần nhất (chỉnh trong Settings). Task cũ hơn chỉ bị ẩn, bấm "Xem tất cả" để hiện lại.
- Lịch vẫn hiện mọi task đã xong (mờ, gạch ngang) để xem lại lịch sử.
- **Lưu trữ** (chuột phải → Lưu trữ, hoặc nút "Lưu trữ n task cũ" cuối cột Đã xong): chuyển note sang `Tasks/Archive/`. Task biến khỏi board và lịch, note và link vẫn còn nguyên.
- Khôi phục: mở note trong `Tasks/Archive/`, chạy lệnh **"Khôi phục task đang mở từ lưu trữ"**.

## Thao tác

| Ở đâu | Làm gì |
|---|---|
| Ribbon / lệnh "Mở Task Hub" | Mở màn hình chính |
| Board | Kéo card giữa các cột; bấm card để xem chi tiết; double-click để mở note |
| Lịch | Kéo / kéo dãn sự kiện; quét chọn một khoảng giờ để tạo task mới; kéo vào hàng "cả ngày" = chỉ đặt hạn |
| Chuột phải vào task (board hoặc lịch) | Mở note / mở bên cạnh, đổi trạng thái, ưu tiên, màu, đặt hạn nhanh, bỏ khung giờ, gắn / tạo note, đổi tên, xoá |
| Panel chi tiết | Đổi trạng thái, ưu tiên, hạn, giờ; "Gắn note có sẵn"; "Tạo note mới" (tự link vào task) |

## Phát triển

```bash
npm install
npm run dev      # build + watch, tự copy vào vault theo vault.config.json
npm run build    # type-check + build bản production
```

- `vault.config.json` (không commit) chứa đường dẫn thư mục plugin trong vault, xem `vault.config.example.json`.
- Bật plugin trong Obsidian: **Settings → Community plugins → Task Hub**.
- Muốn tự reload khi sửa code: cài plugin [Hot Reload](https://github.com/pjeby/hot-reload). Bản `dev` có tạo sẵn file `.hotreload` trong thư mục plugin.

## Cấu trúc code

| File | Vai trò |
|---|---|
| `src/main.ts` | Đăng ký view, lệnh, settings |
| `src/taskStore.ts` | Đọc task + note liên quan, ghi frontmatter, tạo task/note |
| `src/view.ts` | Màn hình chính: toolbar, chuyển board/lịch, panel chi tiết |
| `src/board.ts` | Board 3 cột, kéo thả HTML5 |
| `src/calendar.ts` | Lịch (FullCalendar), kéo thả / kéo dãn / chọn khoảng giờ |
| `src/detail.ts` | Panel chi tiết task |
| `src/modals.ts` | Hộp nhập tên, hộp chọn note |
| `src/dates.ts` | Chuyển đổi ngày giờ local ↔ chuỗi |

## Hướng phát triển tiếp

- Sắp xếp thủ công card trong cột (thứ tự kiểu Linear).
- Bộ lọc theo project / ưu tiên, ô tìm kiếm.
- Hiện cả `due` và khung giờ cùng lúc trên lịch.
- Sub-task, chu kỳ lặp.
- Đồng bộ Google Calendar (OAuth).
