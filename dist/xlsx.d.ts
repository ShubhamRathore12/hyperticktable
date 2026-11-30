/**
 * Dependency-free .xlsx writer (Office Open XML, stored ZIP).
 * Produces real Excel workbooks: typed numbers, real date cells, number formats,
 * bold frozen header, auto-filter and column widths. Works in browsers, workers and Node.
 *
 *   const bytes = toXLSX([{ name: "Candles", columns: [...], rows: [...] }]);
 *   downloadBytes("AAPL_1m.xlsx", bytes, XLSX_MIME);
 */
export declare const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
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
export declare function excelDate(ms: number, utc?: boolean): number;
/** Build an .xlsx workbook. Returns the file bytes. */
export declare function toXLSX(sheets: XlsxSheet[], opts?: {
    utcDates?: boolean;
}): Uint8Array;
/** Minimal ZIP (store, no compression) writer. */
export declare function zip(files: Array<[name: string, content: string | Uint8Array]>): Uint8Array;
/** Download bytes as a file in the browser. */
export declare function downloadBytes(filename: string, bytes: Uint8Array, mime?: string): void;
