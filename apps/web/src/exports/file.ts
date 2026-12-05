import { NextResponse } from 'next/server';
import type { Cell, ExportColumn } from './registry';

// Turns a list into a downloadable Excel (.xlsx) or CSV file. Used by every download route.

export type ExportFormat = 'xlsx' | 'csv';
export const exportFormat = (v: string | null): ExportFormat => (v === 'csv' ? 'csv' : 'xlsx');

const csvCell = (v: Cell) => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  // Quote when needed; a leading = + - @ is prefixed so a spreadsheet never runs it as a formula.
  const safe = /^[=+\-@\t\r]/.test(s) && typeof v !== 'number' ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function exportResponse<R>(title: string, columns: ExportColumn<R>[], rows: R[], format: ExportFormat) {
  const name = `${title} ${new Date().toISOString().slice(0, 10)}`.replace(/[^\w ().-]+/g, '');
  const table = rows.map((r) => columns.map((c) => c.value(r)));
  const headers = { 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name}.${format}"` };

  if (format === 'csv') {
    const body = [columns.map((c) => csvCell(c.header)).join(','), ...table.map((r) => r.map(csvCell).join(','))].join('\r\n');
    // UTF-8 mark so Excel shows ₹ and names in every language correctly.
    return new NextResponse('﻿' + body, { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8' } });
  }
  const { default: writeXlsxFile } = await import('write-excel-file/node');
  const data = [
    columns.map((c) => ({ value: c.header, fontWeight: 'bold' as const, backgroundColor: '#E8EEF5' })),
    ...table.map((r) => r.map((v) => ({ value: v === null || v === undefined || v === '' ? undefined : v }))),
  ];
  const buffer = await writeXlsxFile(data as never, { sheet: title.slice(0, 31), columns: columns.map((c) => ({ width: c.width ?? 14 })), stickyRowsCount: 1 }).toBuffer();
  return new NextResponse(new Uint8Array(buffer), { headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
}
