/* 将 docs/16 报告转换为 DOCX（docx-js）。仅用于生成交付文档，不参与运行时。 */
const fs = require("fs");
const path = require("path");
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  Header, Footer, AlignmentType, LevelFormat, HeadingLevel, BorderStyle,
  WidthType, ShadingType, PageNumber, PageBreak, VerticalAlign,
} = require("docx");

const ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(ROOT, "docs", "16_全面优化与安全加固报告.md");
const OUT = path.join(ROOT, "docs", "16_全面优化与安全加固报告.docx");
const FONT = { ascii: "Arial", hAnsi: "Arial", eastAsia: "Microsoft YaHei" };
const MONO = { ascii: "Consolas", hAnsi: "Consolas", eastAsia: "Microsoft YaHei" };
const CONTENT_WIDTH = 9638; // A4 210mm - 2 × 20mm 边距

const lines = fs.readFileSync(SRC, "utf8").split(/\r?\n/);
const children = [];

function clean(text) {
  return text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

function inlineRuns(text, extra = {}) {
  const value = clean(text);
  const runs = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let match;
  while ((match = re.exec(value)) !== null) {
    if (match.index > last) {
      runs.push(new TextRun({ text: value.slice(last, match.index), ...extra }));
    }
    const token = match[0];
    if (token.startsWith("**")) {
      runs.push(new TextRun({ text: token.slice(2, -2), bold: true, ...extra }));
    } else {
      runs.push(new TextRun({
        text: token.slice(1, -1), font: MONO, size: extra.size || 18,
        shading: { fill: "F2F4F7", type: ShadingType.CLEAR },
      }));
    }
    last = re.lastIndex;
  }
  if (last < value.length) {
    runs.push(new TextRun({ text: value.slice(last), ...extra }));
  }
  return runs.length ? runs : [new TextRun({ text: "", ...extra })];
}

function splitCells(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

function buildTable(header, rows) {
  const cols = header.length;
  const width = Math.floor(CONTENT_WIDTH / cols);
  const border = { style: BorderStyle.SINGLE, size: 1, color: "C9D3DF" };
  const borders = { top: border, bottom: border, left: border, right: border };
  const cell = (text, isHeader) => new TableCell({
    borders,
    width: { size: width, type: WidthType.DXA },
    shading: isHeader ? { fill: "DCE9F5", type: ShadingType.CLEAR } : undefined,
    margins: { top: 50, bottom: 50, left: 80, right: 80 },
    verticalAlign: VerticalAlign.CENTER,
    children: [new Paragraph({
      spacing: { before: 0, after: 0 },
      children: isHeader
        ? [new TextRun({ text: clean(text), bold: true, size: 15, font: FONT })]
        : inlineRuns(text, { size: 15, font: FONT }),
    })],
  });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: new Array(cols).fill(width),
    rows: [
      new TableRow({ cantSplit: true, tableHeader: true, children: header.map((h) => cell(h, true)) }),
      ...rows.map((r) => new TableRow({
        cantSplit: true,
        children: Array.from({ length: cols }, (_, i) => cell(r[i] || "", false)),
      })),
    ],
  });
}

let i = 0;
let firstHeading = true;
while (i < lines.length) {
  const line = lines[i];
  const trimmed = line.trim();

  if (!trimmed) { i += 1; continue; }

  if (trimmed.startsWith("```")) {
    i += 1;
    const code = [];
    while (i < lines.length && !lines[i].trim().startsWith("```")) {
      code.push(lines[i]);
      i += 1;
    }
    i += 1;
    code.forEach((text) => children.push(new Paragraph({
      spacing: { before: 40, after: 40 },
      shading: { fill: "F4F6F9", type: ShadingType.CLEAR },
      children: [new TextRun({ text: text || " ", font: MONO, size: 16 })],
    })));
    children.push(new Paragraph({ spacing: { before: 0, after: 80 } }));
    continue;
  }

  if (/^\|.*\|$/.test(trimmed)) {
    const header = splitCells(trimmed);
    const rows = [];
    i += 1;
    if (i < lines.length && /^\|[\s:|-]+\|$/.test(lines[i].trim())) i += 1;
    while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
      rows.push(splitCells(lines[i].trim()));
      i += 1;
    }
    children.push(buildTable(header, rows));
    children.push(new Paragraph({ spacing: { before: 0, after: 120 } }));
    continue;
  }

  if (trimmed.startsWith("# ")) {
    if (firstHeading) firstHeading = false;
    else children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: inlineRuns(trimmed.slice(2), { size: 34, bold: true }),
    }));
    i += 1;
    continue;
  }
  if (trimmed.startsWith("## ")) {
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: inlineRuns(trimmed.slice(3), { size: 28, bold: true }),
    }));
    i += 1;
    continue;
  }
  if (trimmed.startsWith("### ")) {
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_3,
      children: inlineRuns(trimmed.slice(4), { size: 24, bold: true }),
    }));
    i += 1;
    continue;
  }
  if (trimmed.startsWith("> ")) {
    children.push(new Paragraph({
      spacing: { before: 60, after: 60 },
      indent: { left: 240 },
      children: [new TextRun({
        text: clean(trimmed.slice(2)), italics: true, color: "5B6B82", size: 19, font: FONT,
      })],
    }));
    i += 1;
    continue;
  }
  if (trimmed === "---") {
    children.push(new Paragraph({ spacing: { before: 60, after: 60 } }));
    i += 1;
    continue;
  }
  if (trimmed.startsWith("- ")) {
    children.push(new Paragraph({
      numbering: { reference: "bullets", level: 0 },
      spacing: { before: 20, after: 20 },
      children: inlineRuns(trimmed.slice(2), { size: 20, font: FONT }),
    }));
    i += 1;
    continue;
  }
  const numbered = trimmed.match(/^\d+\.\s+(.*)$/);
  if (numbered) {
    children.push(new Paragraph({
      numbering: { reference: "numbers", level: 0 },
      spacing: { before: 20, after: 20 },
      children: inlineRuns(numbered[1], { size: 20, font: FONT }),
    }));
    i += 1;
    continue;
  }

  children.push(new Paragraph({
    spacing: { before: 40, after: 40 },
    children: inlineRuns(trimmed, { size: 20, font: FONT }),
  }));
  i += 1;
}

const doc = new Document({
  styles: {
    default: { document: { run: { font: FONT, size: 20 } } },
    paragraphStyles: [
      {
        id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { size: 34, bold: true, font: FONT },
        paragraph: { spacing: { before: 240, after: 160 }, outlineLevel: 0, keepNext: false, keepLines: false },
      },
      {
        id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { size: 28, bold: true, font: FONT },
        paragraph: { spacing: { before: 200, after: 120 }, outlineLevel: 1, keepNext: false, keepLines: false },
      },
      {
        id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { size: 24, bold: true, font: FONT },
        paragraph: { spacing: { before: 160, after: 100 }, outlineLevel: 2, keepNext: false, keepLines: false },
      },
    ],
  },
  numbering: {
    config: [
      {
        reference: "bullets",
        levels: [{
          level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 420, hanging: 240 } } },
        }],
      },
      {
        reference: "numbers",
        levels: [{
          level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 420, hanging: 240 } } },
        }],
      },
    ],
  },
  sections: [{
    properties: {
      page: {
        size: { width: 11906, height: 16838 },
        margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 },
      },
    },
    headers: {
      default: new Header({ children: [new Paragraph({
        alignment: AlignmentType.RIGHT,
        children: [new TextRun({ text: "数智卫校 · 校园安全 AI 预警与干预系统", size: 16, color: "7A89A0", font: FONT })],
      })] }),
    },
    footers: {
      default: new Footer({ children: [new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({ text: "第 ", size: 16, color: "7A89A0", font: FONT }),
          new TextRun({ children: [PageNumber.CURRENT], size: 16, color: "7A89A0", font: FONT }),
          new TextRun({ text: " 页", size: 16, color: "7A89A0", font: FONT }),
        ],
      })] }),
    },
    children,
  }],
});

Packer.toBuffer(doc).then((buffer) => {
  fs.writeFileSync(OUT, buffer);
  console.log(`written ${OUT} (${buffer.length} bytes)`);
});
