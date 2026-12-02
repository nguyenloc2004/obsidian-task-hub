/**
 * Đọc / ghi mục mô tả ("## Mô tả") trong nội dung note task.
 * Một mục kéo dài từ dòng tiêu đề tới tiêu đề cấp 1–2 kế tiếp (hoặc hết file).
 * Note chưa có tiêu đề mô tả: phần chữ ngay sau frontmatter (trước tiêu đề đầu tiên) được coi là mô tả.
 */

const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const TOP_HEADING_RE = /^#{1,2}\s/;

/** Dòng tiêu đề cấp 1–2 đầu tiên từ vị trí `from`; không có thì trả về lines.length. */
function nextHeading(lines: string[], from: number): number {
  let i = from;
  while (i < lines.length && !TOP_HEADING_RE.test(lines[i])) i++;
  return i;
}

function split(data: string): { fm: string; lines: string[] } {
  const fm = data.match(FRONTMATTER_RE)?.[0] ?? "";
  return { fm, lines: data.slice(fm.length).split("\n") };
}

export function readSection(data: string, heading: string): string {
  const { lines } = split(data);
  const h = lines.findIndex((l) => l.trim() === heading);
  const start = h === -1 ? 0 : h + 1;
  return lines.slice(start, nextHeading(lines, start)).join("\n").trim();
}

/** Thay nội dung mục; chưa có tiêu đề thì phần chữ đầu note được thay bằng mục mới. */
export function writeSection(data: string, heading: string, content: string): string {
  const text = content.trim();
  const body = text ? ["", text, ""] : [""];
  const { fm, lines } = split(data);
  const h = lines.findIndex((l) => l.trim() === heading);
  if (h !== -1) {
    lines.splice(h + 1, nextHeading(lines, h + 1) - (h + 1), ...body);
  } else {
    lines.splice(0, nextHeading(lines, 0), heading, ...body);
  }
  return fm + lines.join("\n");
}
