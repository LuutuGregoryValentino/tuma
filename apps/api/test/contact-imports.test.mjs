import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, NotFoundException, PayloadTooLargeException, ServiceUnavailableException } from '@nestjs/common';
import { ContactImportsService, buildImportReportCsv, suggestContactMappings } from '../dist/contacts/contact-imports.service.js';
import { ContactsService } from '../dist/contacts/contacts.service.js';
import { MAX_CSV_BYTES, MAX_CSV_ROWS, parseContactCsv } from '../dist/contacts/csv-parser.js';

const ownerA = '00000000-0000-4000-8000-000000000001';
const ownerB = '00000000-0000-4000-8000-000000000002';
const listId = '00000000-0000-4000-8000-000000000020';

class ImportDatabase {
  constructor() {
    this.batch = null;
    this.contacts = [];
    this.lists = [{ id: listId, ownerUserId: ownerA }];
    this.transactions = 0;
    this.rollbacks = 0;
    this.bulkInsertSql = '';
  }

  async query(sql, values = []) { return this.execute(sql, values); }

  async transaction(work) {
    const snapshot = structuredClone({ batch: this.batch, contacts: this.contacts, lists: this.lists });
    this.transactions++;
    try { return await work({ query: (sql, values = []) => this.execute(sql, values) }); }
    catch (error) {
      this.batch = snapshot.batch; this.contacts = snapshot.contacts; this.lists = snapshot.lists;
      this.rollbacks++;
      throw error;
    }
  }

  async execute(sql, values) {
    if (sql.includes('FROM contact_import_batches')) {
      if (sql.includes('FOR UPDATE') || sql.includes('WHERE id=$1 AND owner_user_id=$2')) {
        const batch = this.batch?.id === values[0] && this.batch.ownerUserId === values[1] ? this.batch : null;
        return { rows: batch ? [structuredClone(batch)] : [], rowCount: batch ? 1 : 0 };
      }
      if (sql.includes("status='review'")) return { rows: [{ count: this.batch?.status === 'review' && this.batch.ownerUserId === values[0] ? '1' : '0' }] };
      if (sql.includes("interval '1 hour'")) return { rows: [{ count: '0' }] };
    }
    if (sql.startsWith('INSERT INTO contact_import_batches')) {
      this.batch = { id: 'batch-1', ownerUserId: values[0], originalFilename: values[1], rowCount: values[2], status: 'review', headers: JSON.parse(values[3]), mappings: JSON.parse(values[4]), stagedRows: JSON.parse(values[5]), summary: JSON.parse(values[6]), contactListId: null, createdAt: new Date(), completedAt: null };
      return { rows: [structuredClone(this.batch)], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE contact_import_batches SET mappings=')) {
      this.batch.mappings = JSON.parse(values[2]); this.batch.stagedRows = JSON.parse(values[3]); this.batch.summary = JSON.parse(values[4]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE contact_import_batches SET status=\'completed\'')) {
      this.batch.status = 'completed'; this.batch.contactListId = values[2]; this.batch.stagedRows = JSON.parse(values[3]); this.batch.summary = JSON.parse(values[4]); this.batch.completedAt = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE contact_import_batches SET status=\'cancelled\'')) {
      if (this.batch?.id !== values[0] || this.batch.ownerUserId !== values[1] || this.batch.status !== 'review') return { rows: [], rowCount: 0 };
      this.batch.status = 'cancelled'; this.batch.stagedRows = [];
      return { rows: [{ id: this.batch.id, status: this.batch.status }], rowCount: 1 };
    }
    if (sql.includes('FROM contacts WHERE owner_user_id=$1')) {
      const [owner, phones, emails] = values;
      const rows = this.contacts.filter((contact) => contact.ownerUserId === owner && (phones.includes(contact.normalizedPhone) || emails.includes(contact.normalizedEmail)));
      return { rows: rows.map(({ id, firstName, lastName, normalizedPhone, normalizedEmail }) => ({ id, firstName, lastName, normalizedPhone, normalizedEmail })), rowCount: rows.length };
    }
    if (sql.includes('SELECT id FROM contact_lists WHERE id=$1 AND owner_user_id=$2')) {
      const list = this.lists.find((entry) => entry.id === values[0] && entry.ownerUserId === values[1]);
      return { rows: list ? [{ id: list.id }] : [], rowCount: list ? 1 : 0 };
    }
    if (sql.startsWith('INSERT INTO contact_lists')) {
      const [ownerUserId, name] = values;
      if (this.lists.some((list) => list.ownerUserId === ownerUserId && list.name?.trim().toLowerCase() === name.trim().toLowerCase())) {
        throw Object.assign(new Error('unique'), { code: '23505' });
      }
      const list = { id: `list-${this.lists.length}`, ownerUserId, name };
      this.lists.push(list);
      return { rows: [{ id: list.id }], rowCount: 1 };
    }
    if (sql.startsWith('WITH input AS')) {
      this.bulkInsertSql = sql;
      const [ownerUserId, json, selectedListId] = values;
      const rows = JSON.parse(json);
      for (const row of rows) this.contacts.push({ id: `contact-${this.contacts.length + 1}`, ownerUserId, ...row, contactListId: selectedListId });
      return { rows: [{ imported: String(rows.length) }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
    throw new Error(`Unexpected SQL in unit test: ${sql.slice(0, 80)}`);
  }
}

function services(db) {
  const contacts = new ContactsService(db);
  return { contacts, imports: new ContactImportsService(db, contacts) };
}

test('parses UTF-8 BOM, quotes, commas, escaped quotes, CRLF and empty cells', async () => {
  const result = await parseContactCsv(Buffer.from('\uFEFFFirst name,Email,Notes\r\n"Ada, A.",ada@example.com,"said ""hello"""\r\n,second@example.com,', 'utf8'));
  assert.deepEqual(result.headers, ['First name', 'Email', 'Notes']);
  assert.deepEqual(result.rows, [['Ada, A.', 'ada@example.com', 'said "hello"'], ['', 'second@example.com', '']]);
});

test('rejects empty, header-only, blank-header, duplicate-header and malformed CSV input', async () => {
  await assert.rejects(parseContactCsv(Buffer.alloc(0)), BadRequestException);
  await assert.rejects(parseContactCsv(Buffer.from('name,email\n')), BadRequestException);
  await assert.rejects(parseContactCsv(Buffer.from('name,,email\nAda,a@example.com,x')), BadRequestException);
  await assert.rejects(parseContactCsv(Buffer.from('Phone,phone\n0772,0773')), BadRequestException);
  await assert.rejects(parseContactCsv(Buffer.from('phone,email\n"unfinished,x')), BadRequestException);
  await assert.rejects(parseContactCsv(Buffer.from([0xff, 0xfe, 0x00])), BadRequestException);
});

test('enforces file, field and data row size limits', async () => {
  await assert.rejects(parseContactCsv(Buffer.alloc(MAX_CSV_BYTES + 1)), PayloadTooLargeException);
  await assert.rejects(parseContactCsv(Buffer.from(`phone\n${'1'.repeat(32 * 1024 + 1)}`)), PayloadTooLargeException);
  const tooManyRows = `phone\n${Array.from({ length: MAX_CSV_ROWS + 1 }, () => '0772123456').join('\n')}`;
  await assert.rejects(parseContactCsv(Buffer.from(tooManyRows)), PayloadTooLargeException);
});

test('suggests common header aliases and avoids assigning one column twice', () => {
  assert.deepEqual(suggestContactMappings(['given name', 'surname', 'mobile', 'e-mail', 'City']), {
    firstName: 0, lastName: 1, phone: 2, email: 3,
  });
  assert.deepEqual(suggestContactMappings(['Name', 'Cell', 'Work email']), {
    firstName: null, lastName: null, phone: null, email: null,
  });
});

test('persists a preview batch without creating contacts and preserves unmapped columns', async () => {
  const db = new ImportDatabase();
  const { imports } = services(db);
  const preview = await imports.preview(ownerA, '../../my-contacts.csv', Buffer.from('First name,Phone,City\nAda,0772123456,Kampala'));
  assert.equal(preview.originalFilename, 'my-contacts.csv');
  assert.equal(preview.rowCount, 1);
  assert.equal(preview.rows[0].status, 'valid');
  assert.equal(db.contacts.length, 0);
  assert.deepEqual(db.batch.stagedRows[0].customFields, { City: 'Kampala' });
});

test('reports missing import storage with a safe service-unavailable error', async () => {
  const missingTable = Object.assign(new Error('relation contact_import_batches does not exist; parameter contents omitted'), { code: '42P01' });
  const db = { query: async () => ({ rows: [] }), transaction: async () => { throw missingTable; } };
  const { imports } = services(db);
  await assert.rejects(imports.preview(ownerA, 'x.csv', Buffer.from('email\na@example.com')), (error) => {
    assert.ok(error instanceof ServiceUnavailableException);
    assert.equal(error.getStatus(), 503);
    assert.ok(!JSON.stringify(error.getResponse()).includes('parameter contents'));
    return true;
  });
});

test('marks invalid records and detects duplicates inside a file', async () => {
  const db = new ImportDatabase();
  const { imports } = services(db);
  const preview = await imports.preview(ownerA, 'sample.csv', Buffer.from('phone,email\n0772123456,one@example.com\n0772 123456,two@example.com\n,invalid-email'));
  assert.deepEqual(preview.rows.map((row) => row.status), ['valid', 'duplicate', 'invalid']);
  assert.equal(preview.summary.validRows, 1);
  assert.equal(preview.summary.duplicateRows, 1);
  assert.equal(preview.summary.invalidRows, 1);
});

test('detects duplicates against archived contacts by normalized phone and email', async () => {
  const db = new ImportDatabase();
  db.contacts.push({ id: 'archived-contact', ownerUserId: ownerA, firstName: 'Old', lastName: null, normalizedPhone: '+256772123456', normalizedEmail: 'ada@example.com', archivedAt: new Date() });
  const preview = await services(db).imports.preview(ownerA, 'sample.csv', Buffer.from('phone,email\n0772123456,ADA@example.com'));
  assert.equal(preview.rows[0].status, 'duplicate');
  assert.equal(preview.rows[0].duplicateMatches[0].id, 'archived-contact');
});

test('manual mappings, row edits and exclusions are revalidated and persisted', async () => {
  const db = new ImportDatabase();
  const { imports } = services(db);
  const preview = await imports.preview(ownerA, 'unknown-headers.csv', Buffer.from('Given,Mobile,Mail\nAda,0772123456,ada@example.com\nBob,,bad'));
  const reviewed = await imports.review(ownerA, preview.id, {
    mappings: { firstName: 0, lastName: null, phone: 1, email: 2 },
    changes: [{ rowNumber: 1, excluded: true }, { rowNumber: 2, email: 'bob@example.com' }],
  });
  assert.equal(reviewed.summary.excludedRows, 1);
  assert.equal(reviewed.summary.validRows, 1);
  assert.equal(reviewed.rows[0].excluded, true);
  assert.equal(db.batch.stagedRows[1].email, 'bob@example.com');
  assert.deepEqual(db.batch.mappings, { firstName: 0, lastName: null, phone: 1, email: 2 });
});

test('rejects duplicate column mappings and rows outside the staged batch', async () => {
  const db = new ImportDatabase();
  const { imports } = services(db);
  const preview = await imports.preview(ownerA, 'x.csv', Buffer.from('phone,email\n0772123456,x@example.com'));
  await assert.rejects(imports.review(ownerA, preview.id, { mappings: { phone: 0, email: 0 } }), BadRequestException);
  await assert.rejects(imports.review(ownerA, preview.id, { changes: [{ rowNumber: 2, excluded: true }] }), BadRequestException);
});

test('confirms once, leaves consent unknown and returns the stored result for retries', async () => {
  const db = new ImportDatabase();
  const { imports } = services(db);
  const preview = await imports.preview(ownerA, 'x.csv', Buffer.from('first_name,phone,email\nAda,0772123456,ada@example.com'));
  const first = await imports.confirm(ownerA, preview.id, {});
  const second = await imports.confirm(ownerA, preview.id, {});
  assert.equal(first.importedContacts, 1);
  assert.deepEqual(second, first);
  assert.equal(db.contacts.length, 1);
  assert.equal(db.batch.status, 'completed');
  assert.deepEqual(db.batch.stagedRows, []);
  assert.deepEqual(db.contacts[0].custom_fields, {});
  assert.ok(db.bulkInsertSql.includes("'unknown'"));
});

test('rolls back contacts and batch completion if the import transaction fails', async () => {
  class FailingImportDatabase extends ImportDatabase {
    async execute(sql, values) {
      if (sql.startsWith('WITH input AS')) {
        await super.execute(sql, values);
        throw new Error('simulated consent write failure');
      }
      return super.execute(sql, values);
    }
  }
  const db = new FailingImportDatabase();
  const { imports } = services(db);
  const preview = await imports.preview(ownerA, 'x.csv', Buffer.from('email\na@example.com'));
  await assert.rejects(imports.confirm(ownerA, preview.id, {}), /CSV import confirmation could not be completed/);
  assert.equal(db.contacts.length, 0);
  assert.equal(db.batch.status, 'review');
  assert.equal(db.rollbacks, 1);
});

test('skips existing and in-file duplicates and assigns new contacts to an owned list', async () => {
  const db = new ImportDatabase();
  db.contacts.push({ id: 'already-there', ownerUserId: ownerA, normalizedPhone: '+256772123456', normalizedEmail: null });
  const { imports } = services(db);
  const preview = await imports.preview(ownerA, 'x.csv', Buffer.from('phone,email\n0772123456,old@example.com\n0773123456,new@example.com'));
  const result = await imports.confirm(ownerA, preview.id, { createListName: 'Event guests' });
  assert.equal(result.importedContacts, 1);
  assert.equal(result.skippedDuplicates, 1);
  assert.equal(result.contactsAssignedToList, 1);
  assert.equal(db.contacts.length, 2);
  assert.equal(db.contacts[1].contactListId, result.contactListId);
});

test('rejects access from another owner and cancels review while releasing staged rows', async () => {
  const db = new ImportDatabase();
  const { imports } = services(db);
  const preview = await imports.preview(ownerA, 'x.csv', Buffer.from('email\na@example.com'));
  await assert.rejects(imports.get(ownerB, preview.id), NotFoundException);
  await imports.cancel(ownerA, preview.id);
  assert.equal(db.batch.status, 'cancelled');
  assert.deepEqual(db.batch.stagedRows, []);
  await assert.rejects(imports.confirm(ownerA, preview.id, {}), ConflictException);
});

test('scopes preview batch ownership to the authenticated user', async () => {
  const db = new ImportDatabase();
  const { imports } = services(db);
  const buffer = Buffer.from('email\na@example.com');
  const preview = await imports.preview(ownerA, 'x.csv', buffer);
  const otherOwner = await imports.preview(ownerB, 'x.csv', buffer);
  assert.equal(preview.rowCount, 1);
  assert.equal(otherOwner.status, 'review');
});

test('report CSV quotes cells and neutralizes spreadsheet formulas', () => {
  const csv = buildImportReportCsv({ results: [{ rowNumber: 1, firstName: '=HYPERLINK("https://bad")', lastName: 'O"Neil', phone: null, email: '+SUM(1,1)', status: 'valid', excluded: false, reasons: [], duplicateMatches: [] }] });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=HYPERLINK("));
  assert.ok(csv.includes('"O""Neil"'));
  assert.ok(csv.includes("'+SUM(1,1)"));
});
