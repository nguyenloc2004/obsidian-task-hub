# Task Hub (Obsidian plugin)

Quản lý task ngay trong vault: **board kiểu Linear** (Chưa làm / Đang làm / Đã xong) + **lịch kiểu Google Calendar** (ngày / tuần / tháng), kéo thả được. Mỗi task là một note, và mỗi task hiện các **note liên quan** (note nghiên cứu, note ghi chú...).

## Luồng hoạt động

1. **Đọc task**: Plugin lấy mọi note trong thư mục `Tasks/` (đổi được trong Settings) từ `metadataCache` (dữ liệu Obsidian đã index sẵn).
2. **Tìm note liên quan**: Với mỗi task, gom các note mà task link tới **và** các note link tới task (backlink).
3. **Hiển thị**: Board nhóm task theo `status`; lịch đặt task theo `start`/`end` (khối giờ) hoặc `due` (hàng cả ngày).
4. **Kéo thả**: Kéo card sang cột khác → đổi `status`. Kéo / kéo dãn sự kiện trên lịch → đổi `due` / `start` / `end`. Mọi thay đổi ghi thẳng vào frontmatter của note task.
5. **Tự cập nhật**: Sửa note bằng tay thì board và lịch cũng tự cập nhật. Plugin chỉ đọc lại **đúng file vừa đổi**; sửa một note không liên quan tới task thì board / lịch không vẽ lại.

## Định dạng một task

`Tasks/Làm bài Day 18.md`
```markdown
---
id: 3f9a1c07b2e4             # plugin tự sinh, không đổi khi đổi tên / lưu trữ
status: in-progress        # todo | in-progress | done
priority: high             # urgent | high | medium | low | none
due: 2026-12-05            # hạn chót → hiện ở hàng "cả ngày"
start: 2026-12-04T14:00    # (tuỳ chọn) khung giờ làm → khối trên lưới giờ
end: 2026-12-04T16:00
project: "[[AI20K]]"
color: blue                 # (tuỳ chọn) red | orange | yellow | green | cyan | blue | purple | pink
parent: "[[Ôn tập AI20K]]"  # (tuỳ chọn) task cha → task này là task con
repeat: weekly              # (tuỳ chọn) xem mục "Task lặp lại"
order: 1500                 # plugin tự ghi khi kéo thả sắp xếp thủ công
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

## Lọc và tìm kiếm

Thanh lọc dưới thanh công cụ, áp dụng cho cả board và lịch:
- Ô **tìm kiếm** theo tên task / project, không cần gõ dấu ("lam bai" tìm ra "Làm bài").
- Lọc theo **project**, **ưu tiên**, **màu**, nút **Quá hạn**.
- Bộ lọc, chế độ xem và kiểu sắp xếp được nhớ khi mở lại Obsidian.

## Sắp xếp thủ công

Chọn "Sắp xếp: Thủ công" (mặc định) rồi kéo card lên / xuống trong cột, có vạch xanh báo vị trí thả.
Plugin ghi `order` = trung bình `order` của hai card kề bên, nên mỗi lần kéo thường chỉ sửa 1 file.
Card chưa có `order` nằm dưới, xếp theo ưu tiên. Hai kiểu còn lại: theo Ưu tiên, theo Hạn. Cột "Đã xong" luôn xếp theo ngày xong.

## Hạn và khung giờ trên lịch

- Task chỉ có `due` → một mục ở hàng "Cả ngày".
- Task có `start`/`end` → khối giờ. Nếu có thêm `due` thì hàng "Cả ngày" của ngày hạn có **nhãn ⚑** (viền đứt, đỏ nếu quá hạn). Kéo nhãn sang ngày khác = đổi hạn.

## Note đã tạo trên lịch

Lịch hiện cả **note thường** theo property `created` (`2026-12-03 14:23`). Note không có `created` không hiện.
Nút ở thanh lịch chuyển 3 chế độ:
- **Ẩn**.
- **Gọn** (mặc định): mỗi ngày một nhãn "n note"; bấm để xem danh sách và mở note.
- **Chi tiết**: từng note là một dòng mỏng đặt đúng giờ tạo; rê chuột để xem trước nội dung.

Note không kéo thả được (kéo sẽ làm sai `created`). Ô tìm kiếm lọc cả tên note.
Thư mục task luôn bị loại; thư mục khác loại trong Settings (mặc định `Template`).

## Task con và checklist

- **Task con** = note task có `parent: "[[Task cha]]"`. Tạo bằng nút + ở mục "Task con" trong panel chi tiết, hoặc chuột phải → "Thêm task con".
  Task cha hiện tiến độ (thanh % và "2/5" trên card); task con hiện tên task cha phía trên tiêu đề.
- **Checklist**: viết `- [ ] bước 1` trong note task, card hiện số ô đã tick.

## Task lặp lại

Đặt `repeat` (panel chi tiết → Lặp lại, hoặc chuột phải → Lặp lại…). Khi task được đánh dấu xong, plugin tạo note cho **lần tiếp theo**
(tên kèm ngày, ví dụ `Ôn flashcard 2026-12-09`), dời `due` / `start` / `end`, bỏ tick checklist; note cũ giữ lại làm lịch sử.

| Giá trị | Nghĩa |
|---|---|
| `daily` · `weekly` · `monthly` · `yearly` | Hằng ngày / tuần / tháng / năm |
| `weekdays` | Thứ 2 – thứ 6 |
| `every 3 days` · `every 2 weeks` · `every 2 months` | Mỗi N ngày / tuần / tháng |
| `every mon, thu` (hoặc `every t2, t5`) | Các thứ trong tuần |

Lần tiếp theo luôn rơi vào sau hôm nay: task hằng ngày quá hạn 3 hôm, xong hôm nay → lần sau là ngày mai.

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
| Chuột phải vào task (board hoặc lịch) | Mở note / mở bên cạnh, đổi trạng thái, ưu tiên, màu, lặp lại, thêm task con, đặt hạn nhanh, bỏ khung giờ, gắn / tạo note, đổi tên, xoá |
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
| `src/filter.ts` | Bộ lọc, tìm kiếm không dấu |
| `src/sorting.ts` | Các kiểu sắp xếp card |
| `src/recurrence.ts` | Đọc quy tắc `repeat`, tính hạn lần tiếp theo |
| `src/sections.ts` | Đọc / ghi mục "## Mô tả" |
| `src/taskMenu.ts` | Menu chuột phải |

## Hướng phát triển tiếp

- Đồng bộ Google Calendar: (1) xem lịch Google qua link iCal, (2) đẩy task lên Google Calendar (OAuth), (3) hai chiều.
- Một task có nhiều buổi làm (nhiều khung giờ).
- Hiện trước các lần lặp tương lai trên lịch.
- Chia board theo project (swimlane).
