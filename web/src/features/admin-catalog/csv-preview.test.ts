import { describe, expect, it } from 'vitest';
import { CsvScanner, scanFile, validateScan } from './csv-preview';

const scan = (chunks: string[], limit?: number) => { const s = new CsvScanner(limit); chunks.forEach((c) => s.push(c)); return s.finish(); };

describe('CsvScanner', () => {
  it('parses quoted fields, escaped quotes and embedded newlines', () => {
    const s = scan(['a,b\n"x, y","he said ""hi"""\n"line1\nline2",z\n']);
    expect(s.preview).toEqual([['a', 'b'], ['x, y', 'he said "hi"'], ['line1\nline2', 'z']]);
    expect(s.dataRows).toBe(2);
  });
  it('strips BOM and handles CRLF and blank lines', () => {
    const s = scan(['﻿name,type\r\n\r\nA,LENDER\r\nB,INSURER']);
    expect(s.header).toEqual(['name', 'type']); expect(s.dataRows).toBe(2);
  });
  it('is chunk-boundary safe', () => {
    const s = scan(['a,b\n"x"', '"y",2\n', '3,4']);
    expect(s.preview[1]).toEqual(['x"y', '2']); expect(s.dataRows).toBe(2);
  });
  it('counts beyond the preview limit without storing rows', () => {
    const lines = ['h'].concat(Array.from({ length: 1000 }, (_, i) => String(i))).join('\n');
    const s = scan([lines], 200);
    expect(s.preview.length).toBe(200); expect(s.dataRows).toBe(1000);
  });
  it('detects NUL bytes', () => { expect(scan(['a,b\n\u0000,1']).hasNul).toBe(true); });
});

describe('validateScan', () => {
  const expected = { required: ['legalName', 'displayName', 'type'], all: ['legalName', 'displayName', 'type', 'contactEmail'] };
  it('rejects non-csv, oversize, binary, too many rows, bad headers', () => {
    expect(validateScan(scan(['a\n1']), { name: 'x.xlsx', size: 10 }).ok).toBe(false);
    expect(validateScan(scan(['a\n1']), { name: 'x.csv', size: 6 * 1024 * 1024 }).errors.join()).toMatch(/5 MB/);
    expect(validateScan(scan(['a\u0000\n1']), { name: 'x.csv', size: 10 }).errors.join()).toMatch(/Binary/);
    const big = scan(['h\n' + '1\n'.repeat(5001)]);
    expect(validateScan(big, { name: 'x.csv', size: 100 }).errors.join()).toMatch(/limit/);
    const bad = validateScan(scan(['legalName,foo\nA,B']), { name: 'x.csv', size: 20 }, expected);
    expect(bad.errors.join()).toMatch(/Missing required column\(s\): displayName, type/); expect(bad.errors.join()).toMatch(/Unknown column\(s\): foo/);
  });
  it('accepts a valid file', () => {
    const r = validateScan(scan(['legalName,displayName,type\nA Co,A,LENDER\n']), { name: 'p.CSV', size: 50 }, expected);
    expect(r.ok).toBe(true); expect(r.dataRows).toBe(1);
  });
});

describe('scanFile', () => {
  it('reads a File in slices', async () => {
    const f = new File(['﻿legalName,displayName,type\nA,B,LENDER\n'], 'p.csv', { type: 'text/csv' });
    const r = await scanFile(f, undefined, 7);
    expect(r.header).toEqual(['legalName', 'displayName', 'type']); expect(r.dataRows).toBe(1);
  });
});

describe('validateScan with extra column patterns', () => {
  const expected = { required: ['a'], all: ['a', 'b'], extra: /^attr_[a-z][a-z0-9_]{1,50}$/ };
  const meta = { name: 'x.csv', size: 10 };
  it('allows attr_ columns, rejects other unknowns and duplicates', () => {
    expect(validateScan(scan(['a,b,attr_network_hospitals\n1,2,3']), meta, expected).ok).toBe(true);
    const bad = validateScan(scan(['a,b,Attr_Bad,zzz,a\n1,2,3,4,5']), meta, expected);
    expect(bad.errors.join(' ')).toMatch(/Unknown column\(s\): Attr_Bad, zzz/);
    expect(bad.errors.join(' ')).toMatch(/Duplicated column\(s\): a/);
  });
});
