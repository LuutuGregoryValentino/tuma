import { Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import type { CreateContactDto, ListContactsQueryDto, RecordConsentEventDto, UpdateContactDto } from './contact.dto';
import { assertHasContactMethod, normalizeContactInput } from './contact-normalization';

type ContactRow = {
  id: string; ownerUserId: string; firstName: string | null; lastName: string | null;
  phone: string | null; normalizedPhone: string | null; email: string | null;
  normalizedEmail: string | null; customFields: Record<string, unknown>;
  createdAt: Date; updatedAt: Date; archivedAt: Date | null;
};

const contactColumns = `id, owner_user_id AS "ownerUserId", first_name AS "firstName",
  last_name AS "lastName", phone, normalized_phone AS "normalizedPhone", email,
  normalized_email AS "normalizedEmail", custom_fields AS "customFields",
  created_at AS "createdAt", updated_at AS "updatedAt", archived_at AS "archivedAt"`;

@Injectable()
export class ContactsService {
  constructor(private readonly database: DatabaseService) {}

  async create(ownerUserId: string, dto: CreateContactDto) {
    const input = normalizeContactInput(dto);
    assertHasContactMethod(input.phone, input.email);
    const contact = await this.database.transaction((client) => this.createInTransaction(client, ownerUserId, dto));
    return { contact, possibleDuplicates: await this.findDuplicates(ownerUserId, input.normalizedPhone, input.normalizedEmail, contact.id) };
  }

  async createInTransaction(client: PoolClient, ownerUserId: string, dto: CreateContactDto) {
    if (dto.listId) {
      const ownedList = await client.query('SELECT 1 FROM contact_lists WHERE id=$1 AND owner_user_id=$2 FOR UPDATE', [dto.listId, ownerUserId]);
      if (!ownedList.rowCount) throw new NotFoundException('Contact list not found.');
    }
    const input = normalizeContactInput(dto);
    assertHasContactMethod(input.phone, input.email);
    const result = await client.query<ContactRow>(
      `INSERT INTO contacts (owner_user_id, first_name, last_name, phone, normalized_phone,
         email, normalized_email, custom_fields)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${contactColumns}`,
      [ownerUserId, input.firstName, input.lastName, input.phone, input.normalizedPhone,
        input.email, input.normalizedEmail, input.customFields ?? {}],
    );
    await client.query(
      `INSERT INTO contact_channel_consents (contact_id, channel, state)
       SELECT $1, channel, 'unknown' FROM unnest(ARRAY['sms','whatsapp','email']::text[]) AS channel`,
      [result.rows[0].id],
    );
    if (dto.listId) {
      await client.query('INSERT INTO contact_list_memberships (owner_user_id, list_id, contact_id) VALUES ($1,$2,$3)', [ownerUserId, dto.listId, result.rows[0].id]);
    }
    return result.rows[0];
  }

  async createManyInTransaction(
    client: PoolClient,
    ownerUserId: string,
    inputRows: Array<{ rowNumber: number; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; customFields: Record<string, string> }>,
    contactListId: string | null,
  ) {
    const normalizedRows = inputRows.map((row) => {
      const contact = normalizeContactInput(row);
      assertHasContactMethod(contact.phone, contact.email);
      return {
        row_number: row.rowNumber, first_name: contact.firstName, last_name: contact.lastName,
        phone: contact.phone, normalized_phone: contact.normalizedPhone, email: contact.email,
        normalized_email: contact.normalizedEmail, custom_fields: contact.customFields ?? {},
      };
    });
    if (!normalizedRows.length) return 0;
    const result = await client.query<{ imported: string }>(
      `WITH input AS (
         SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(
           row_number integer, first_name text, last_name text, phone text, normalized_phone text,
           email text, normalized_email text, custom_fields jsonb
         )
       ), inserted AS (
         INSERT INTO contacts (owner_user_id, first_name, last_name, phone, normalized_phone,
           email, normalized_email, custom_fields)
         SELECT $1, first_name, last_name, phone, normalized_phone, email, normalized_email, custom_fields FROM input
         RETURNING id
       ), consents AS (
         INSERT INTO contact_channel_consents (contact_id, channel, state)
         SELECT inserted.id, channel, 'unknown' FROM inserted
         CROSS JOIN unnest(ARRAY['sms','whatsapp','email']::text[]) AS channel
         RETURNING contact_id
       ), memberships AS (
         INSERT INTO contact_list_memberships (owner_user_id, list_id, contact_id)
         SELECT $1, $3::uuid, inserted.id FROM inserted WHERE $3::uuid IS NOT NULL
         RETURNING contact_id
       )
       SELECT count(*)::text AS imported FROM inserted`,
      [ownerUserId, JSON.stringify(normalizedRows), contactListId],
    );
    return Number(result.rows[0]?.imported ?? 0);
  }

  async stats(ownerUserId: string) {
    const result = await this.database.query<{ total: string; active: string; archived: string; withPhone: string; withEmail: string }>(
      `SELECT count(*) AS total,
         count(*) FILTER (WHERE archived_at IS NULL) AS active,
         count(*) FILTER (WHERE archived_at IS NOT NULL) AS archived,
         count(*) FILTER (WHERE phone IS NOT NULL) AS "withPhone",
         count(*) FILTER (WHERE email IS NOT NULL) AS "withEmail"
       FROM contacts WHERE owner_user_id=$1`, [ownerUserId],
    );
    const row = result.rows[0] ?? { total: '0', active: '0', archived: '0', withPhone: '0', withEmail: '0' };
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
  }

  async list(ownerUserId: string, query: ListContactsQueryDto) {
    const values: unknown[] = [ownerUserId];
    const where = ['owner_user_id = $1'];
    const status = query.status ?? (query.includeArchived ? 'all' : 'active');
    if (status === 'active') where.push('archived_at IS NULL');
    if (status === 'archived') where.push('archived_at IS NOT NULL');
    if (query.q?.trim()) {
      values.push(`%${query.q.trim()}%`);
      const searchParam = `$${values.length}`;
      where.push(`(first_name ILIKE ${searchParam} OR last_name ILIKE ${searchParam}
        OR phone ILIKE ${searchParam} OR email ILIKE ${searchParam}
        OR concat_ws(' ', first_name, last_name) ILIKE ${searchParam})`);
    }
    if (query.listId) {
      values.push(query.listId);
      where.push(`EXISTS (SELECT 1 FROM contact_list_memberships m WHERE m.owner_user_id=$1 AND m.contact_id=contacts.id AND m.list_id=$${values.length})`);
    }
    if (query.excludeListId) {
      values.push(query.excludeListId);
      where.push(`NOT EXISTS (SELECT 1 FROM contact_list_memberships m WHERE m.owner_user_id=$1 AND m.contact_id=contacts.id AND m.list_id=$${values.length})`);
    }
    if (query.method === 'phone') where.push('phone IS NOT NULL');
    if (query.method === 'email') where.push('email IS NOT NULL');
    if (query.method === 'both') where.push('phone IS NOT NULL AND email IS NOT NULL');
    if (query.method === 'either') where.push('(phone IS NOT NULL OR email IS NOT NULL)');
    if (query.method === 'none') where.push('phone IS NULL AND email IS NULL');
    const predicate = where.join(' AND ');
    const count = await this.database.query<{ total: string }>(`SELECT count(*) AS total FROM contacts WHERE ${predicate}`, values);
    const total = Number(count.rows[0]?.total ?? 0);
    values.push(query.limit, (query.page - 1) * query.limit);
    const rows = await this.database.query<ContactRow>(
      `SELECT ${contactColumns},
         COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) ORDER BY l.name)
           FROM contact_list_memberships m JOIN contact_lists l ON l.id=m.list_id AND l.owner_user_id=m.owner_user_id
           WHERE m.owner_user_id=contacts.owner_user_id AND m.contact_id=contacts.id), '[]'::jsonb) AS lists,
         COALESCE((SELECT jsonb_object_agg(c.channel, c.state) FROM contact_channel_consents c WHERE c.contact_id=contacts.id), '{}'::jsonb) AS consents
       FROM contacts WHERE ${predicate}
       ORDER BY created_at DESC, id DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    return { data: rows.rows, pagination: { page: query.page, limit: query.limit, total, pageCount: Math.ceil(total / query.limit) } };
  }

  async get(ownerUserId: string, id: string) {
    const result = await this.database.query<ContactRow>(
      `SELECT ${contactColumns} FROM contacts WHERE id = $1 AND owner_user_id = $2`, [id, ownerUserId],
    );
    if (!result.rows[0]) throw new NotFoundException('Contact not found.');
    return result.rows[0];
  }

  async details(ownerUserId: string, id: string) {
    const contact = await this.get(ownerUserId, id);
    const [lists, consents, history] = await Promise.all([
      this.database.query<{ id: string; name: string }>(
        `SELECT l.id, l.name FROM contact_list_memberships m JOIN contact_lists l
          ON l.id=m.list_id AND l.owner_user_id=m.owner_user_id
         WHERE m.owner_user_id=$1 AND m.contact_id=$2 ORDER BY l.name`, [ownerUserId, id],
      ),
      this.consent(ownerUserId, id),
      this.consentHistory(ownerUserId, id),
    ]);
    return { contact, lists: lists.rows, consents, consentHistory: history };
  }

  async consentHistory(ownerUserId: string, contactId: string) {
    await this.get(ownerUserId, contactId);
    const result = await this.database.query<{ id: string; channel: string; eventType: string; source: string; evidence: Record<string, unknown>; dateObtained: string | null; purpose: string | null; recordedByUserId: string | null; recordedIp: string | null; recordedAt: Date; occurredAt: Date }>(
      `SELECT e.id, e.channel, e.event_type AS "eventType", e.source, e.evidence,
         e.date_obtained AS "dateObtained", e.purpose, e.recorded_by_user_id AS "recordedByUserId",
         e.recorded_ip AS "recordedIp", e.recorded_at AS "recordedAt", e.occurred_at AS "occurredAt"
       FROM contact_consent_events e JOIN contacts c ON c.id=e.contact_id
       WHERE e.contact_id=$1 AND c.owner_user_id=$2 ORDER BY e.occurred_at DESC, e.id DESC LIMIT 100`, [contactId, ownerUserId],
    );
    return result.rows;
  }

  async update(ownerUserId: string, id: string, dto: UpdateContactDto) {
    const existing = await this.get(ownerUserId, id);
    const input = normalizeContactInput({
      firstName: Object.prototype.hasOwnProperty.call(dto, 'firstName') ? dto.firstName ?? undefined : existing.firstName ?? undefined,
      lastName: Object.prototype.hasOwnProperty.call(dto, 'lastName') ? dto.lastName ?? undefined : existing.lastName ?? undefined,
      phone: Object.prototype.hasOwnProperty.call(dto, 'phone') ? dto.phone : existing.phone ?? undefined,
      email: Object.prototype.hasOwnProperty.call(dto, 'email') ? dto.email : existing.email ?? undefined,
      customFields: Object.prototype.hasOwnProperty.call(dto, 'customFields') ? dto.customFields : existing.customFields,
    });
    assertHasContactMethod(input.phone, input.email);
    const result = await this.database.query<ContactRow>(
      `UPDATE contacts SET first_name=$3, last_name=$4, phone=$5, normalized_phone=$6,
         email=$7, normalized_email=$8, custom_fields=$9, updated_at=now()
       WHERE id=$1 AND owner_user_id=$2 RETURNING ${contactColumns}`,
      [id, ownerUserId, input.firstName, input.lastName, input.phone, input.normalizedPhone,
        input.email, input.normalizedEmail, input.customFields ?? {}],
    );
    return { contact: result.rows[0], possibleDuplicates: await this.findDuplicates(ownerUserId, input.normalizedPhone, input.normalizedEmail, id) };
  }

  async archive(ownerUserId: string, id: string) {
    const result = await this.database.query<ContactRow>(
      `UPDATE contacts SET archived_at=now(), updated_at=now()
       WHERE id=$1 AND owner_user_id=$2 AND archived_at IS NULL RETURNING ${contactColumns}`,
      [id, ownerUserId],
    );
    if (!result.rows[0]) throw new NotFoundException('Contact not found.');
    return result.rows[0];
  }

  async restore(ownerUserId: string, id: string) {
    const result = await this.database.query<ContactRow>(
      `UPDATE contacts SET archived_at=NULL, updated_at=now()
       WHERE id=$1 AND owner_user_id=$2 AND archived_at IS NOT NULL RETURNING ${contactColumns}`,
      [id, ownerUserId],
    );
    if (!result.rows[0]) throw new NotFoundException('Archived contact not found.');
    return result.rows[0];
  }

  async archiveMany(ownerUserId: string, ids: string[]) {
    const result = await this.database.query(
      `UPDATE contacts SET archived_at=now(), updated_at=now()
       WHERE owner_user_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL RETURNING id`, [ownerUserId, ids],
    );
    return { changed: result.rowCount ?? 0 };
  }

  async restoreMany(ownerUserId: string, ids: string[]) {
    const result = await this.database.query(
      `UPDATE contacts SET archived_at=NULL, updated_at=now()
       WHERE owner_user_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NOT NULL RETURNING id`, [ownerUserId, ids],
    );
    return { changed: result.rowCount ?? 0 };
  }

  async consent(ownerUserId: string, contactId: string) {
    await this.get(ownerUserId, contactId);
    const result = await this.database.query<{ channel: string; state: string; source: string | null; dateObtained: string | null; purpose: string | null; evidence: Record<string, unknown>; updatedAt: Date }>(
      `SELECT c.channel, c.state, c.source, c.date_obtained AS "dateObtained", c.purpose, c.evidence, c.updated_at AS "updatedAt"
       FROM contact_channel_consents c JOIN contacts p ON p.id=c.contact_id
       WHERE c.contact_id=$1 AND p.owner_user_id=$2 ORDER BY c.channel`, [contactId, ownerUserId],
    );
    const current = new Map(result.rows.map((row) => [row.channel, row]));
    return ['sms', 'whatsapp', 'email'].map((channel) => current.get(channel) ?? { channel, state: 'unknown', source: null, dateObtained: null, purpose: null, evidence: {}, updatedAt: null });
  }

  async recordConsent(ownerUserId: string, contactId: string, dto: RecordConsentEventDto, recordedIp: string | null = null) {
    const state = dto.eventType === 'granted' ? 'opted_in' : 'opted_out';
    const evidence = { ...(dto.evidence ?? {}), ...(dto.evidenceReference ? { reference: dto.evidenceReference } : {}), ...(dto.evidenceDescription ? { description: dto.evidenceDescription } : {}) };
    await this.database.transaction(async (client) => {
      await this.assertContactOwned(client, ownerUserId, contactId);
      await client.query(
        `INSERT INTO contact_consent_events (contact_id, channel, event_type, source, evidence, date_obtained, purpose, recorded_by_user_id, recorded_ip, recorded_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())`,
        [contactId, dto.channel, dto.eventType, dto.source, evidence, dto.dateObtained ?? null, dto.purpose ?? null, ownerUserId, recordedIp],
      );
      await client.query(
        `INSERT INTO contact_channel_consents (contact_id, channel, state, source, date_obtained, purpose, evidence, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (contact_id, channel) DO UPDATE
         SET state=EXCLUDED.state, source=EXCLUDED.source, date_obtained=EXCLUDED.date_obtained,
             purpose=EXCLUDED.purpose, evidence=EXCLUDED.evidence, updated_at=now()`,
        [contactId, dto.channel, state, dto.source, dto.dateObtained ?? null, dto.purpose ?? null, evidence],
      );
    });
    return this.consent(ownerUserId, contactId);
  }

  private async assertContactOwned(client: PoolClient, ownerUserId: string, contactId: string) {
    const result = await client.query('SELECT 1 FROM contacts WHERE id=$1 AND owner_user_id=$2 FOR UPDATE', [contactId, ownerUserId]);
    if (!result.rowCount) throw new NotFoundException('Contact not found.');
  }

  private async findDuplicates(ownerUserId: string, phone: string | null, email: string | null, exceptId: string) {
    if (!phone && !email) return [];
    const result = await this.database.query<{ id: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; normalizedPhone: string | null; normalizedEmail: string | null }>(
      `SELECT id, first_name AS "firstName", last_name AS "lastName", phone, email,
         normalized_phone AS "normalizedPhone", normalized_email AS "normalizedEmail"
       FROM contacts WHERE owner_user_id=$1 AND id<>$2
         AND (($3::text IS NOT NULL AND normalized_phone=$3)
           OR ($4::text IS NOT NULL AND normalized_email=$4))
       ORDER BY created_at DESC LIMIT 20`, [ownerUserId, exceptId, phone, email],
    );
    return result.rows.map((row) => ({
      id: row.id, firstName: row.firstName, lastName: row.lastName, phone: row.phone, email: row.email,
      matchedOn: [row.normalizedPhone === phone && phone ? 'phone' : null, row.normalizedEmail === email && email ? 'email' : null].filter(Boolean),
    }));
  }
}
