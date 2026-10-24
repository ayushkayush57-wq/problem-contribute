/**
 * Bounded CSV scanner for import pre-checks. Streams the file in chunks, keeps only the first
 * `previewLimit` records in memory and counts every non-empty record (quote-aware, so embedded
 * newlines do not inflate the count). Mirrors the server limits: 5 MB, 5000 data rows, no NUL bytes.
 */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;
export const PREVIEW_LINES = 200;

export class CsvScanner {
  records = 0;             // non-empty records seen, header included
  preview: string[][] = [];
  hasNul = false;
  private field = '';
  private row: string[] = [];
  private inQuotes = false;
  private pendingQuote = false; // saw a quote inside a quoted field; may be an escape
  private started = false;
  private rowHasContent = false;
  constructor(private readonly previewLimit = PREVIEW_LINES) {}

  push(chunk: string): void {
    if (!chunk) return;
    if (chunk.includes('\u0000')) this.hasNul = true;
    let text = chunk;
    if (!this.started) { this.started = true; if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); }
    for (let i = 0; i < text.length; i++) {
      const c = text[i]!;
      if (this.pendingQuote) {
        this.pendingQuote = false;
        if (c === '"') { this.field += '"'; continue; }
        this.inQuotes = false; // the quote closed the field; fall through to handle c
      }
      if (this.inQuotes) {
        if (c === '"') this.pendingQuote = true; else this.field += c;
        continue;
      }
      if (c === '"' && this.field === '') { this.inQuotes = true; this.rowHasContent = true; }
      else if (c === ',') { this.row.push(this.field.trim()); this.field = ''; this.rowHasContent = true; }
      else if (c === '\n' || c === '\r') { this.endRecord(); }
      else { this.field += c; this.rowHasContent = true; }
    }
  }

  private endRecord(): void {
    if (!this.rowHasContent && this.field === '' && this.row.length === 0) return; // skip empty line (also swallows the \n of \r\n)
    this.row.push(this.field.trim());
    this.records++;
    if (this.preview.length < this.previewLimit) this.preview.push(this.row);
    this.row = []; this.field = ''; this.rowHasContent = false;
  }

  finish(): this {
    if (this.pendingQuote) { this.pendingQuote = false; this.inQuotes = false; }
    this.endRecord();
    return this;
  }
  get dataRows(): number { return Math.max(0, this.records - 1); }
  get header(): string[] { return this.preview[0] ?? []; }
}

/** `extra`: extra column names matching this pattern are allowed (e.g. attr_<key>). */
export interface ExpectedColumns { required: string[]; all: string[]; extra?: RegExp }

export interface CsvCheck {
  ok: boolean;
  errors: string[];
  header: string[];
  previewRows: string[][];
  dataRows: number;
}

export function validateScan(s: CsvScanner, meta: { name: string; size: number }, expected?: ExpectedColumns): CsvCheck {
  const errors: string[] = [];
  if (!/\.csv$/i.test(meta.name)) errors.push('Only .csv files are accepted. Export your sheet as CSV (UTF-8).');
  if (meta.size === 0) errors.push('The file is empty.');
  if (meta.size > MAX_IMPORT_BYTES) errors.push('File is larger than 5 MB.');
  if (s.hasNul) errors.push('Binary files are not accepted. Export your sheet as CSV (UTF-8).');
  if (s.dataRows > MAX_IMPORT_ROWS) errors.push(`The file has ${s.dataRows.toLocaleString('en-IN')} data rows; the limit is ${MAX_IMPORT_ROWS.toLocaleString('en-IN')}.`);
  if (expected && s.header.length) {
    const h = s.header;
    const missing = expected.required.filter((c) => !h.includes(c));
    const unknown = h.filter((c) => !expected.all.includes(c) && !expected.extra?.test(c));
    const dupes = h.filter((c, i) => h.indexOf(c) !== i);
    if (missing.length) errors.push(`Missing required column(s): ${missing.join(', ')}.`);
    if (unknown.length) errors.push(`Unknown column(s): ${unknown.join(', ')}. Extra columns are rejected.`);
    if (dupes.length) errors.push(`Duplicated column(s): ${[...new Set(dupes)].join(', ')}.`);
  }
  return { ok: errors.length === 0, errors, header: s.header, previewRows: s.preview.slice(1), dataRows: s.dataRows };
}

/** Reads the file in 64 KB slices (never the whole file as one string). */
export async function scanFile(file: File, expected?: ExpectedColumns, chunk = 65536): Promise<CsvCheck> {
  const scanner = new CsvScanner();
  const dec = new TextDecoder('utf-8');
  if (/\.csv$/i.test(file.name) && file.size <= MAX_IMPORT_BYTES) {
    for (let off = 0; off < file.size; off += chunk) {
      const buf = await file.slice(off, Math.min(off + chunk, file.size)).arrayBuffer();
      scanner.push(dec.decode(buf, { stream: off + chunk < file.size }));
    }
    scanner.finish();
  }
  return validateScan(scanner, { name: file.name, size: file.size }, expected);
}
