/**
 * Dependency-free .xlsx writer (Office Open XML, stored ZIP).
 * Produces real Excel workbooks: typed numbers, real date cells, number formats,
 * bold frozen header, auto-filter and column widths. Works in browsers, workers and Node.
 *
 *   const bytes = toXLSX([{ name: "Candles", columns: [...], rows: [...] }]);
 *   downloadBytes("AAPL_1m.xlsx", bytes, XLSX_MIME);
 */

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export type XlsxValue = string | number | boolean | Date | null | undefined;

export interface XlsxColumn {
  header: string;
  /** Excel number format, e.g. "0.00", "#,##0", "0.00%", "yyyy-mm-dd hh:mm:ss". */
  format?: string;
  /** Column width in characters. */
  width?: number;
}

export interface XlsxSheet {
  name: string;
  columns: XlsxColumn[];
  rows: XlsxValue[][];
  /** Freeze the header row (default true). */
  freezeHeader?: boolean;
  /** Add an auto-filter over the data (default true). */
  autoFilter?: boolean;
}

/**
 * Excel serial date from a JS timestamp. By default uses the local time zone so
 * cells show the same wall-clock time the user saw; pass `utc = true` for UTC.
 */
export function excelDate(ms: number, utc = false): number {
  const offset = utc ? 0 : -new Date(ms).getTimezoneOffset() * 60_000;
  return (ms + offset) / 86_400_000 + 25_569;
}

const enc = new TextEncoder();
const xmlEsc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)
    // strip characters that are illegal in XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

function colName(i: number): string {
  let s = "";
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

function sheetName(name: string, used: Set<string>): string {
  let base = name.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "Sheet";
  let n = base, k = 2;
  while (used.has(n.toLowerCase())) n = `${base.slice(0, 28)} ${k++}`;
  used.add(n.toLowerCase());
  return n;
}

/** Build an .xlsx workbook. Returns the file bytes. */
export function toXLSX(sheets: XlsxSheet[], opts: { utcDates?: boolean } = {}): Uint8Array {
  if (!sheets.length) throw new Error("hypertick: at least one sheet is required");

  // ---- styles: 0 default, 1 header, then one xf per distinct number format
  const fmtIds = new Map<string, number>(); // format code -> numFmtId
  const xfOf = new Map<string, number>(); // format code -> cellXfs index
  const builtin: Record<string, number> = { "0": 1, "0.00": 2, "#,##0": 3, "#,##0.00": 4, "0%": 9, "0.00%": 10 };
  let nextFmt = 164;
  for (const s of sheets) for (const c of s.columns) {
    const f = c.format;
    if (!f || xfOf.has(f)) continue;
    const id = builtin[f] ?? fmtIds.get(f) ?? nextFmt++;
    if (!(f in builtin)) fmtIds.set(f, id);
    xfOf.set(f, 2 + xfOf.size);
  }
  const numFmts = [...fmtIds].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${xmlEsc(code)}"/>`).join("");
  const xfs = [...xfOf.keys()].map((f) => `<xf numFmtId="${builtin[f] ?? fmtIds.get(f)}" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>`).join("");
  const styles =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    (fmtIds.size ? `<numFmts count="${fmtIds.size}">${numFmts}</numFmts>` : "") +
    `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>` +
    `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF3B4A6B"/><bgColor indexed="64"/></patternFill></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${2 + xfOf.size}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>${xfs}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

  // ---- worksheets
  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  const sheetXml = sheets.map((s) => {
    const ncol = Math.max(1, s.columns.length);
    const lastCol = colName(ncol - 1);
    const lastRow = s.rows.length + 1;
    const cols = s.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? Math.max(10, c.header.length + 4)}" customWidth="1"/>`).join("");
    const parts: string[] = [];
    parts.push(`<row r="1">` + s.columns.map((c, i) => `<c r="${colName(i)}1" s="1" t="inlineStr"><is><t>${xmlEsc(c.header)}</t></is></c>`).join("") + `</row>`);
    const style = s.columns.map((c) => (c.format ? xfOf.get(c.format)! : 0));
    for (let r = 0; r < s.rows.length; r++) {
      const row = s.rows[r]!;
      let cells = "";
      for (let i = 0; i < row.length; i++) {
        const v = row[i];
        if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) continue;
        const ref = `${colName(i)}${r + 2}`;
        const st = style[i] ? ` s="${style[i]}"` : "";
        if (typeof v === "number") cells += `<c r="${ref}"${st}><v>${v}</v></c>`;
        else if (v instanceof Date) cells += `<c r="${ref}"${st}><v>${excelDate(v.getTime(), opts.utcDates)}</v></c>`;
        else if (typeof v === "boolean") cells += `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
        else cells += `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
      }
      parts.push(`<row r="${r + 2}">${cells}</row>`);
    }
    const freeze = s.freezeHeader !== false
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
    const filter = s.autoFilter !== false && s.rows.length ? `<autoFilter ref="A1:${lastCol}${lastRow}"/>` : "";
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<dimension ref="A1:${lastCol}${lastRow}"/>${freeze}<sheetFormatPr defaultRowHeight="15"/>` +
      (cols ? `<cols>${cols}</cols>` : "") +
      `<sheetData>${parts.join("")}</sheetData>${filter}</worksheet>`
    );
  });

  const workbook =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${names.map((n, i) => `<sheet name="${xmlEsc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>` +
    (sheets.some((s) => s.autoFilter !== false && s.rows.length)
      ? `<definedNames>${sheets.map((s, i) => s.autoFilter !== false && s.rows.length
          ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xmlEsc(names[i]!.replace(/'/g, "''"))}'!$A$1:$${colName(Math.max(1, s.columns.length) - 1)}$${s.rows.length + 1}</definedName>`
          : "").join("")}</definedNames>`
      : "") +
    `</workbook>`;
  const wbRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
    `</Types>`;

  return zip([
    ["[Content_Types].xml", contentTypes],
    ["_rels/.rels", rootRels],
    ["xl/workbook.xml", workbook],
    ["xl/_rels/workbook.xml.rels", wbRels],
    ["xl/styles.xml", styles],
    ...sheetXml.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, x] as [string, string]),
  ]);
}

// ------------------------------------------------------------- tiny ZIP

let crcTable: Uint32Array | null = null;
function crc32(buf: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Minimal ZIP (store, no compression) writer. */
export function zip(files: Array<[name: string, content: string | Uint8Array]>): Uint8Array {
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameB = enc.encode(name);
    const data = typeof content === "string" ? enc.encode(content) : content;
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nameB.length, true); lh.setUint16(28, 0, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nameB.length, true);
    ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true);
    ch.setUint32(42, offset, true);
    const local = concat([new Uint8Array(lh.buffer), nameB, data]);
    locals.push(local);
    centrals.push(concat([new Uint8Array(ch.buffer), nameB]));
    offset += local.length;
  }
  const central = concat(centrals);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, central.length, true); end.setUint32(16, offset, true);
  return concat([...locals, central, new Uint8Array(end.buffer)]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Download bytes as a file in the browser. */
export function downloadBytes(filename: string, bytes: Uint8Array, mime = XLSX_MIME): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
