import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { parse } from 'csv-parse';

export const MAX_CSV_BYTES = 5 * 1024 * 1024;
export const MAX_CSV_ROWS = 10_000;
export const MAX_CSV_FIELD_BYTES = 32 * 1024;
export const MAX_CSV_COLUMNS = 100;

export type ParsedContactCsv = { headers: string[]; rows: string[][] };

export async function parseContactCsv(buffer: Buffer): Promise<ParsedContactCsv> {
  if (buffer.byteLength === 0) throw new BadRequestException('The CSV file is empty.');
  if (buffer.byteLength > MAX_CSV_BYTES) throw new PayloadTooLargeException('CSV files must be 5 MB or smaller.');

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new BadRequestException('The file must use UTF-8 text encoding.');
  }
  if (text.includes('\0')) throw new BadRequestException('The file contains invalid binary content. Upload a UTF-8 CSV file.');
  if (/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) {
    throw new BadRequestException('The file contains unsupported control characters.');
  }

  const parser = parse(text, {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: false,
    max_record_size: MAX_CSV_FIELD_BYTES,
    record_delimiter: ['\r\n', '\n', '\r'],
  });
  const records: string[][] = [];
  try {
    for await (const record of parser) {
      if (record.length > MAX_CSV_COLUMNS) throw new BadRequestException(`CSV files may contain at most ${MAX_CSV_COLUMNS} columns.`);
      if (record.some((value: string) => Buffer.byteLength(value, 'utf8') > MAX_CSV_FIELD_BYTES)) {
        throw new PayloadTooLargeException('CSV fields must be 32 KB or smaller.');
      }
      records.push(record.map((value: string) => value));
      if (records.length > MAX_CSV_ROWS + 1) throw new PayloadTooLargeException(`CSV files may contain at most ${MAX_CSV_ROWS} data rows.`);
    }
  } catch (error) {
    if (error instanceof BadRequestException || error instanceof PayloadTooLargeException) throw error;
    throw new BadRequestException('The CSV could not be parsed. Check the header row, quoting, and that each row has the same number of columns.');
  }

  if (records.length === 0) throw new BadRequestException('The CSV file has no header row.');
  if (records.length === 1) throw new BadRequestException('The CSV has a header but no contact rows. Add at least one row and try again.');
  const headers = records[0].map((header) => header.trim());
  if (headers.length === 0 || headers.every((header) => header === '')) throw new BadRequestException('The CSV file has no header row.');
  if (headers.some((header) => header === '')) throw new BadRequestException('Every CSV column needs a header.');
  if (headers.some((header) => Buffer.byteLength(header, 'utf8') > 200)) throw new BadRequestException('CSV headers must be 200 bytes or smaller.');

  const normalized = headers.map((header) => header.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''));
  if (new Set(normalized).size !== normalized.length) throw new BadRequestException('CSV column names must be unique, ignoring spaces and punctuation.');
  for (const [index, row] of records.slice(1).entries()) {
    if (row.length !== headers.length) throw new BadRequestException(`CSV row ${index + 2} has a different number of columns than the header.`);
  }
  return { headers, rows: records.slice(1) };
}
