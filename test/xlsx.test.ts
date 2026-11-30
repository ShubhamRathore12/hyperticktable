import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { toXLSX, excelDate } from "../src/index.ts";

/** Read a stored ZIP's central directory -> { name: text }. */
function unzip(buf: Uint8Array): Record<string, string> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let end = buf.length - 22;
  while (dv.getUint32(end, true) !== 0x06054b50) end--;
  const count = dv.getUint16(end + 10, true);
  let p = dv.getUint32(end + 16, true);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    assert.equal(dv.getUint32(p, true), 0x02014b50);
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nlen));
    assert.equal(dv.getUint32(off, true), 0x04034b50);
    const lnlen = dv.getUint16(off + 26, true), lext = dv.getUint16(off + 28, true);
    const data = buf.subarray(off + 30 + lnlen + lext, off + 30 + lnlen + lext + size);
    out[name] = new TextDecoder().decode(method === 0 ? data : inflateRawSync(data));
    p += 46 + nlen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return out;
}

test("writes a valid xlsx package with typed cells and formats", () => {
  const bytes = toXLSX([
    { name: "Candles", columns: [{ header: "Time", format: "yyyy-mm-dd hh:mm:ss" }, { header: "Close", format: "0.00" }, { header: "Note" }],
      rows: [[new Date(Date.UTC(2026, 0, 1)), 101.25, "a<b & \"c\""], [new Date(Date.UTC(2026, 0, 2)), NaN, null]] },
    { name: "Summary", columns: [{ header: "Field" }, { header: "Value" }], rows: [["Symbol", "XH"]] },
  ], { utcDates: true });
  const files = unzip(bytes);
  for (const f of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]) assert.ok(files[f], f);
  const s1 = files["xl/worksheets/sheet1.xml"]!;
  assert.match(s1, /<c r="A2" s="\d+"><v>46023<\/v><\/c>/); // 2026-01-01 serial
  assert.match(s1, /<c r="B2" s="\d+"><v>101.25<\/v><\/c>/);
  assert.match(s1, /a&lt;b &amp; &quot;c&quot;/);
  assert.doesNotMatch(s1, /r="B3"/); // NaN skipped
  assert.match(s1, /state="frozen"/);
  assert.match(files["xl/styles.xml"]!, /formatCode="yyyy-mm-dd hh:mm:ss"/);
  assert.match(files["xl/workbook.xml"]!, /name="Summary"/);
});

test("excelDate", () => {
  assert.equal(excelDate(Date.UTC(1970, 0, 1), true), 25569);
  assert.equal(excelDate(Date.UTC(2026, 0, 1, 12), true), 46023.5);
});
