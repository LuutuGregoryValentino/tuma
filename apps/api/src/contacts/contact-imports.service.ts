import { BadRequestException, ConflictException, HttpException, Injectable, InternalServerErrorException, Logger, NotFoundException, PayloadTooLargeException, ServiceUnavailableException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import type { PoolClient } from 'pg';
import type { QueryResultRow } from 'pg';
import { DatabaseService } from '../database/database.service';
import { ContactsService } from './contacts.service';
import type { ConfirmContactImportDto, ContactImportRowsQueryDto, ReviewContactImportDto } from './contact.dto';
import { assertHasContactMethod, normalizeContactInput } from './contact-normalization';
import { MAX_CSV_ROWS, parseContactCsv } from './csv-parser';

const STANDARD_FIELDS = ['firstName', 'lastName', 'phone', 'email'] as const;
type StandardField = (typeof STANDARD_FIELDS)[number];
type Mapping = Record<StandardField, number | null>;
type ImportStatus = 'valid' | 'duplicate' | 'invalid';
type ImportRow = {
  rowNumber: number; sourceValues: string[]; edits: Partial<Record<StandardField, string | null>>;
  excluded: boolean; firstName: string | null; lastName: string | null; phone: string | null;
  normalizedPhone: string | null; email: string | null; normalizedEmail: string | null;
  customFields: Record<string, string>; status: ImportStatus; reasons: string[]; warnings: string[];
  duplicateMatches: Array<{ type: 'contact' | 'row'; id?: string; rowNumber?: number; name?: string; matchedOn: string[] }>;
};
type ImportQuery = <T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) => Promise<{ rows: T[] }>;
type BatchRow = { id: string; ownerUserId: string; originalFilename: string; rowCount: number; status: 'review' | 'completed' | 'cancelled'; headers: string[]; mappings: Mapping; stagedRows: ImportRow[]; summary: Record<string, unknown>; contactListId: string | null; createdAt: Date; completedAt: Date | null };
const batchColumns = `id, owner_user_id AS "ownerUserId", original_filename AS "originalFilename",
  row_count AS "rowCount", status, headers, mappings, staged_rows AS "stagedRows", summary,
  contact_list_id AS "contactListId", created_at AS "createdAt", completed_at AS "completedAt"`;

const synonyms: Record<StandardField, string[]> = {
  firstName: ['firstname', 'givenname', 'forename'],
  lastName: ['lastname', 'surname', 'familyname'],
  phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'telephone', 'contactnumber'],
  email: ['email', 'emailaddress', 'e-mail'],
};

function canonicalHeader(header: string) {
  return header.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function suggestContactMappings(headers: string[]): Mapping {
  const mapping: Mapping = { firstName: null, lastName: null, phone: null, email: null };
  const used = new Set<number>();
  for (const field of STANDARD_FIELDS) {
    const aliases = new Set(synonyms[field].map(canonicalHeader));
    const index = headers.findIndex((header, position) => !used.has(position) && aliases.has(canonicalHeader(header)));
    if (index >= 0) {
      mapping[field] = index;
      used.add(index);
    }
  }
  return mapping;
}

function validateMapping(mapping: Partial<Mapping>, headers: string[]): Mapping {
  const normalized = Object.fromEntries(STANDARD_FIELDS.map((field) => [field, mapping[field] ?? null])) as Mapping;
  const indices = STANDARD_FIELDS.map((field) => normalized[field]).filter((index): index is number => index !== null);
  if (indices.some((index) => !Number.isInteger(index) || index < 0 || index >= headers.length)) {
    throw new BadRequestException('Choose a valid CSV column for each mapped field.');
  }
  if (new Set(indices).size !== indices.length) throw new BadRequestException('A CSV column can only be mapped to one standard field.');
  return normalized;
}

function safeFilename(filename: string) {
  const base = filename.split(/[\\/]/).pop() ?? 'contacts.csv';
  const safe = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
  if (!safe.toLowerCase().endsWith('.csv')) throw new BadRequestException('Upload a file with a .csv extension.');
  return safe || 'contacts.csv';
}

function countSummary(rows: ImportRow[]) {
  const total = rows.length;
  const valid = rows.filter((row) => row.status === 'valid' && !row.excluded).length;
  const duplicates = rows.filter((row) => row.status === 'duplicate' && !row.excluded).length;
  const invalid = rows.filter((row) => row.status === 'invalid' && !row.excluded).length;
  const excluded = rows.filter((row) => row.excluded).length;
  const needsAttention = rows.filter((row) => row.excluded || row.status !== 'valid' || row.warnings.length > 0).length;
  return { totalRows: total, validRows: valid, duplicateRows: duplicates, invalidRows: invalid, excludedRows: excluded, rowsNeedingAttention: needsAttention };
}

function publicRow(row: ImportRow) {
  return {
    rowNumber: row.rowNumber,
    excluded: row.excluded,
    firstName: row.firstName,
    lastName: row.lastName,
    phone: row.phone,
    email: row.email,
    status: row.status,
    reasons: row.reasons,
    warnings: row.warnings,
    duplicateMatches: row.duplicateMatches,
  };
}

function csvCell(value: unknown) {
  let text = value == null ? '' : String(value);
  if (/^[\s\uFEFF]*[=+\-@]/u.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildImportReportCsv(summary: { results?: ImportRow[] }) {
  const heading = ['row_number', 'first_name', 'last_name', 'phone', 'email', 'result', 'reason'];
  const rows = (summary.results ?? []).map((row) => [
    row.rowNumber, row.firstName, row.lastName, row.phone, row.email,
    row.excluded ? 'excluded' : row.status === 'valid' ? 'imported' : row.status,
    row.reasons.join('; ') || row.duplicateMatches.map((match) => match.type === 'row' ? `Duplicate of row ${match.rowNumber}` : `Matches existing contact ${match.id}`).join('; '),
  ]);
  return `\uFEFF${[heading, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

@Injectable()
export class ContactImportsService {
  private readonly logger = new Logger(ContactImportsService.name);

  constructor(private readonly database: DatabaseService, private readonly contacts: ContactsService) {}

  async preview(ownerUserId: string, originalFilename: string, buffer: Buffer) {
    const filename = safeFilename(originalFilename);
    const parsed = await parseContactCsv(buffer);
    const mappings = suggestContactMappings(parsed.headers);
    const rows = await this.validateRows(ownerUserId, parsed.headers, parsed.rows, mappings, []);
    return this.withSafeStorageErrors('preview', () => this.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 9481))', [ownerUserId]);
      const batches = await client.query<{ count: string }>(
        `SELECT count(*) AS count FROM contact_import_batches
         WHERE owner_user_id=$1 AND created_at > now() - interval '1 hour'`, [ownerUserId],
      );
      if (Number(batches.rows[0]?.count ?? 0) >= 10) throw new HttpException('You have reached the CSV preview limit. Try again later.', 429);
      const active = await client.query<{ count: string }>(
        `SELECT count(*) AS count FROM contact_import_batches WHERE owner_user_id=$1 AND status='review'`, [ownerUserId],
      );
      if (Number(active.rows[0]?.count ?? 0) >= 5) throw new ConflictException('Finish or cancel an existing import before starting another.');
      const result = await client.query<BatchRow>(
        `INSERT INTO contact_import_batches (owner_user_id, original_filename, row_count, headers, mappings, staged_rows, summary)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${batchColumns}`,
        [ownerUserId, filename, rows.length, JSON.stringify(parsed.headers), JSON.stringify(mappings), JSON.stringify(rows), JSON.stringify(countSummary(rows))],
      );
      return this.previewResponse(result.rows[0], 1, 50, 'all');
    }));
  }

  async get(ownerUserId: string, id: string) {
    const batch = await this.findBatch(ownerUserId, id);
    return {
      id: batch.id, originalFilename: batch.originalFilename, rowCount: batch.rowCount,
      status: batch.status, headers: batch.headers, mappings: batch.mappings,
      summary: batch.summary, createdAt: batch.createdAt, completedAt: batch.completedAt,
    };
  }

  async rows(ownerUserId: string, id: string, query: ContactImportRowsQueryDto) {
    const batch = await this.findBatch(ownerUserId, id);
    if (batch.status !== 'review') throw new ConflictException('This import is no longer available for review.');
    return this.pageRows(batch, query.page, query.limit, query.status);
  }

  async review(ownerUserId: string, id: string, dto: ReviewContactImportDto) {
    return this.withSafeStorageErrors('review', () => this.database.transaction(async (client) => {
      const batch = await this.lockBatch(client, ownerUserId, id);
      if (batch.status !== 'review') throw new ConflictException('This import is no longer available for review.');
      const mappings = validateMapping(dto.mappings ?? batch.mappings, batch.headers);
      const changes = new Map((dto.changes ?? []).map((change) => [change.rowNumber, change]));
      if ([...changes.keys()].some((rowNumber) => rowNumber < 1 || rowNumber > batch.rowCount)) {
        throw new BadRequestException('A changed row number is outside this import.');
      }
      const rows = await this.validateRows(ownerUserId, batch.headers, batch.stagedRows.map((row) => row.sourceValues), mappings, batch.stagedRows, changes, this.clientQuery(client));
      const summary = countSummary(rows);
      await client.query(
        `UPDATE contact_import_batches SET mappings=$3, staged_rows=$4, summary=$5
         WHERE id=$1 AND owner_user_id=$2 AND status='review'`, [id, ownerUserId, JSON.stringify(mappings), JSON.stringify(rows), JSON.stringify(summary)],
      );
      const refreshed = { ...batch, mappings, stagedRows: rows, summary };
      return this.previewResponse(refreshed, 1, 50, 'all');
    }));
  }

  async confirm(ownerUserId: string, id: string, dto: ConfirmContactImportDto) {
    if (dto.listId && dto.createListName) throw new BadRequestException('Choose an existing list or create a new list, not both.');
    return this.withSafeStorageErrors('confirmation', () => this.database.transaction(async (client) => {
      const batch = await this.lockBatch(client, ownerUserId, id);
      if (batch.status === 'completed') return batch.summary;
      if (batch.status !== 'review') throw new ConflictException('This import was cancelled and cannot be completed.');

      const rows = await this.validateRows(ownerUserId, batch.headers, batch.stagedRows.map((row) => row.sourceValues), batch.mappings, batch.stagedRows, undefined, this.clientQuery(client));
      const eligible = rows.filter((row) => row.status === 'valid' && !row.excluded);
      let contactListId: string | null = null;
      if (dto.listId) {
        const list = await client.query<{ id: string }>('SELECT id FROM contact_lists WHERE id=$1 AND owner_user_id=$2 FOR UPDATE', [dto.listId, ownerUserId]);
        if (!list.rows[0]) throw new NotFoundException('Contact list not found.');
        contactListId = list.rows[0].id;
      } else if (dto.createListName && eligible.length > 0) {
        try {
          const list = await client.query<{ id: string }>(
            'INSERT INTO contact_lists (owner_user_id, name) VALUES ($1,$2) RETURNING id', [ownerUserId, dto.createListName],
          );
          contactListId = list.rows[0].id;
        } catch (error) {
          if (this.pgCode(error) === '23505') throw new ConflictException('A contact list with that name already exists.');
          throw error;
        }
      }

      const inserted = eligible.length > 0
        ? await this.contacts.createManyInTransaction(client, ownerUserId, eligible.map((row) => ({
          rowNumber: row.rowNumber, firstName: row.firstName, lastName: row.lastName,
          phone: row.phone, email: row.email, customFields: row.customFields,
        })), contactListId)
        : 0;
      const results = rows.map((row) => ({
        rowNumber: row.rowNumber, firstName: row.firstName, lastName: row.lastName, phone: row.phone,
        email: row.email, excluded: row.excluded, status: row.status, reasons: row.reasons,
        duplicateMatches: row.duplicateMatches,
      }));
      const duplicateCount = rows.filter((row) => row.status === 'duplicate' && !row.excluded).length;
      const invalidCount = rows.filter((row) => row.status === 'invalid' && !row.excluded).length;
      const excludedCount = rows.filter((row) => row.excluded).length;
      const summary = {
        ...countSummary(rows), importedContacts: inserted,
        skippedDuplicates: duplicateCount,
        invalidOrExcludedRows: invalidCount + excludedCount,
        contactsAssignedToList: contactListId ? inserted : 0,
        contactListId,
        results,
      };
      await client.query(
        `UPDATE contact_import_batches SET status='completed', contact_list_id=$3,
           staged_rows=$4, summary=$5, completed_at=now()
         WHERE id=$1 AND owner_user_id=$2 AND status='review'`, [id, ownerUserId, contactListId, JSON.stringify([]), JSON.stringify(summary)],
      );
      return summary;
    }));
  }

  async cancel(ownerUserId: string, id: string) {
    const result = await this.database.query(
      `UPDATE contact_import_batches SET status='cancelled', staged_rows='[]'::jsonb
       WHERE id=$1 AND owner_user_id=$2 AND status='review' RETURNING id, status`, [id, ownerUserId],
    );
    if (!result.rows[0]) {
      const batch = await this.findBatch(ownerUserId, id);
      if (batch.status !== 'review') throw new ConflictException('Only an import awaiting review can be cancelled.');
      throw new NotFoundException('Import not found.');
    }
    return result.rows[0];
  }

  async report(ownerUserId: string, id: string) {
    const batch = await this.findBatch(ownerUserId, id);
    if (batch.status !== 'completed') throw new ConflictException('Complete the import before downloading its report.');
    return buildImportReportCsv(batch.summary as { results?: ImportRow[] });
  }

  private async validateRows(
    ownerUserId: string, headers: string[], sourceRows: string[][], mappingInput: Partial<Mapping>,
    previousRows: ImportRow[], changes?: Map<number, ReviewContactImportDto['changes'] extends (infer T)[] | undefined ? T : never>,
    executor: ImportQuery = <T extends QueryResultRow>(text: string, values?: unknown[]) => this.database.query<T>(text, values),
  ): Promise<ImportRow[]> {
    if (sourceRows.length > MAX_CSV_ROWS) throw new PayloadTooLargeException(`CSV files may contain at most ${MAX_CSV_ROWS} data rows.`);
    const mapping = validateMapping(mappingInput, headers);
    const oldRows = new Map(previousRows.map((row) => [row.rowNumber, row]));
    const drafts: ImportRow[] = sourceRows.map((sourceValues, index) => {
      const rowNumber = index + 1;
      const prior = oldRows.get(rowNumber);
      const change = changes?.get(rowNumber);
      const edits = { ...(prior?.edits ?? {}) } as ImportRow['edits'];
      if (change) {
        for (const field of STANDARD_FIELDS) {
          if (Object.prototype.hasOwnProperty.call(change, field)) edits[field] = change[field] as string | null;
        }
      }
      const getValue = (field: StandardField) => {
        if (Object.prototype.hasOwnProperty.call(edits, field)) return edits[field];
        const column = mapping[field];
        return column === null ? null : sourceValues[column] ?? null;
      };
      const firstName = getValue('firstName')?.trim() || null;
      const lastName = getValue('lastName')?.trim() || null;
      const rawPhone = getValue('phone') ?? null;
      const rawEmail = getValue('email') ?? null;
      const customFields: Record<string, string> = {};
      const mapped = new Set(Object.values(mapping).filter((value): value is number => value !== null));
      headers.forEach((header, column) => {
        if (!mapped.has(column) && sourceValues[column]?.trim()) customFields[header] = sourceValues[column].trim();
      });
      const warnings: string[] = [];
      if (!firstName && !lastName) warnings.push('Add a first or last name if you have one.');
      if (rawPhone && !rawEmail) warnings.push('No email address; only phone channels can be used.');
      if (rawEmail && !rawPhone) warnings.push('No phone number; only email can be used.');
      return {
        rowNumber, sourceValues, edits, excluded: change?.excluded ?? prior?.excluded ?? false,
        firstName, lastName, phone: null, normalizedPhone: null, email: null, normalizedEmail: null,
        customFields, status: 'valid' as ImportStatus, reasons: [] as string[], warnings, duplicateMatches: [] as ImportRow['duplicateMatches'],
      };
    });

    const candidates: Array<{ row: (typeof drafts)[number]; normalizedPhone: string | null; normalizedEmail: string | null }> = [];
    for (const row of drafts) {
      try {
        if ((row.firstName?.length ?? 0) > 100 || (row.lastName?.length ?? 0) > 100) throw new BadRequestException('Names must be 100 characters or fewer.');
        const rawPhone = Object.prototype.hasOwnProperty.call(row.edits, 'phone')
          ? row.edits.phone ?? null : mapping.phone === null ? null : row.sourceValues[mapping.phone] ?? null;
        const rawEmail = Object.prototype.hasOwnProperty.call(row.edits, 'email')
          ? row.edits.email ?? null : mapping.email === null ? null : row.sourceValues[mapping.email] ?? null;
        if ((rawPhone?.length ?? 0) > 64) throw new BadRequestException('Phone numbers must be 64 characters or fewer.');
        if ((rawEmail?.length ?? 0) > 254) throw new BadRequestException('Email addresses must be 254 characters or fewer.');
        const normalized = normalizeContactInput({ firstName: row.firstName ?? undefined, lastName: row.lastName ?? undefined, phone: rawPhone, email: rawEmail, customFields: row.customFields });
        if (normalized.email && !isEmail(normalized.email)) throw new BadRequestException('Enter a valid email address.');
        assertHasContactMethod(normalized.phone, normalized.email);
        row.firstName = normalized.firstName;
        row.lastName = normalized.lastName;
        row.phone = normalized.phone;
        row.normalizedPhone = normalized.normalizedPhone;
        row.email = normalized.email;
        row.normalizedEmail = normalized.normalizedEmail;
        candidates.push({ row, normalizedPhone: normalized.normalizedPhone, normalizedEmail: normalized.normalizedEmail });
      } catch (error) {
        row.status = 'invalid';
        row.reasons = [error instanceof Error ? error.message : 'The row contains invalid contact data.'];
      }
    }

    const phones = [...new Set(candidates.map(({ normalizedPhone }) => normalizedPhone).filter((value): value is string => Boolean(value)))];
    const emails = [...new Set(candidates.map(({ normalizedEmail }) => normalizedEmail).filter((value): value is string => Boolean(value)))];
    const existing = phones.length || emails.length
      ? await executor<{ id: string; firstName: string | null; lastName: string | null; normalizedPhone: string | null; normalizedEmail: string | null }>(
        `SELECT id, first_name AS "firstName", last_name AS "lastName",
           normalized_phone AS "normalizedPhone", normalized_email AS "normalizedEmail"
         FROM contacts WHERE owner_user_id=$1
           AND (($2::text[] <> '{}'::text[] AND normalized_phone=ANY($2::text[]))
             OR ($3::text[] <> '{}'::text[] AND normalized_email=ANY($3::text[])))`,
        [ownerUserId, phones, emails],
      )
      : { rows: [] };
    const seenPhones = new Map<string, number>();
    const seenEmails = new Map<string, number>();
    for (const candidate of candidates) {
      const row = candidate.row;
      const matches = existing.rows.flatMap((contact) => {
        const matchedOn = [
          contact.normalizedPhone && contact.normalizedPhone === candidate.normalizedPhone ? 'phone' : null,
          contact.normalizedEmail && contact.normalizedEmail === candidate.normalizedEmail ? 'email' : null,
        ].filter((value): value is string => Boolean(value));
        return matchedOn.length ? [{ type: 'contact' as const, id: contact.id, name: [contact.firstName, contact.lastName].filter(Boolean).join(' ') || undefined, matchedOn }] : [];
      });
      const duplicateRows = new Map<number, string[]>();
      if (candidate.normalizedPhone && seenPhones.has(candidate.normalizedPhone)) duplicateRows.set(seenPhones.get(candidate.normalizedPhone)!, ['phone']);
      if (candidate.normalizedEmail && seenEmails.has(candidate.normalizedEmail)) duplicateRows.set(seenEmails.get(candidate.normalizedEmail)!, ['email']);
      for (const [priorRow, matchedOn] of duplicateRows) row.duplicateMatches.push({ type: 'row', rowNumber: priorRow, matchedOn });
      row.duplicateMatches.push(...matches);
      if (row.duplicateMatches.length) {
        row.status = 'duplicate';
        row.reasons = row.duplicateMatches.map((match) => match.type === 'row'
          ? `${match.matchedOn.join(' and ')} matches row ${match.rowNumber} in this CSV.`
          : `${match.matchedOn.join(' and ')} matches an existing contact${match.name ? ` (${match.name})` : ''}.`);
      }
      if (!row.excluded && row.status === 'valid') {
        if (candidate.normalizedPhone) seenPhones.set(candidate.normalizedPhone, row.rowNumber);
        if (candidate.normalizedEmail) seenEmails.set(candidate.normalizedEmail, row.rowNumber);
      }
    }
    return drafts;
  }

  private async findBatch(ownerUserId: string, id: string) {
    const result = await this.database.query<BatchRow>(
      `SELECT ${batchColumns} FROM contact_import_batches WHERE id=$1 AND owner_user_id=$2`, [id, ownerUserId],
    );
    if (!result.rows[0]) throw new NotFoundException('Import not found.');
    return result.rows[0];
  }

  private async lockBatch(client: PoolClient, ownerUserId: string, id: string) {
    const result = await client.query<BatchRow>(
      `SELECT ${batchColumns} FROM contact_import_batches WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`, [id, ownerUserId],
    );
    if (!result.rows[0]) throw new NotFoundException('Import not found.');
    return result.rows[0];
  }

  private clientQuery(client: PoolClient): ImportQuery {
    return <T extends QueryResultRow>(text: string, values?: unknown[]) => client.query<T>(text, values);
  }

  private previewResponse(batch: BatchRow, page: number, limit: number, status: ContactImportRowsQueryDto['status']) {
    return {
      id: batch.id, originalFilename: batch.originalFilename, rowCount: batch.rowCount,
      status: batch.status, headers: batch.headers, mappings: batch.mappings, summary: batch.summary,
      ...this.pageRows(batch, page, limit, status),
    };
  }

  private pageRows(batch: BatchRow, page: number, limit: number, status: ContactImportRowsQueryDto['status']) {
    const filtered = status === 'all' ? batch.stagedRows : batch.stagedRows.filter((row) => row.status === status);
    const start = (page - 1) * limit;
    return { rows: filtered.slice(start, start + limit).map(publicRow), pagination: { page, limit, total: filtered.length, pageCount: Math.ceil(filtered.length / limit) } };
  }

  private pgCode(error: unknown) {
    return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined;
  }

  private async withSafeStorageErrors<T>(operation: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const code = this.pgCode(error);
      this.logger.error(`CSV import ${operation} failed (SQLSTATE ${code ?? 'unknown'}).`);
      if (code === '42P01') {
        throw new ServiceUnavailableException('CSV import storage is not initialized. Please contact support.');
      }
      if (code?.startsWith('08')) {
        throw new ServiceUnavailableException('CSV import storage is temporarily unavailable. Please retry shortly.');
      }
      throw new InternalServerErrorException(`The CSV import ${operation} could not be completed. Please retry.`);
    }
  }
}
