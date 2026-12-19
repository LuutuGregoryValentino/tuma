import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import type { CreateContactListDto, ListContactListsQueryDto, ListContactMembersQueryDto, UpdateContactListDto } from './contact.dto';

type ContactListRow = { id: string; name: string; description: string | null; createdAt: Date; updatedAt: Date };
const listColumns = `id, name, description, created_at AS "createdAt", updated_at AS "updatedAt"`;

@Injectable()
export class ContactListsService {
  constructor(private readonly database: DatabaseService) {}

  async create(ownerUserId: string, dto: CreateContactListDto) {
    try {
      const result = await this.database.query<ContactListRow>(
        `INSERT INTO contact_lists (owner_user_id, name, description) VALUES ($1,$2,$3) RETURNING ${listColumns}`,
        [ownerUserId, dto.name, dto.description || null],
      );
      return result.rows[0];
    } catch (error) {
      this.mapDuplicateName(error);
    }
  }

  async list(ownerUserId: string, query: ListContactListsQueryDto) {
    const count = await this.database.query<{ total: string }>('SELECT count(*) AS total FROM contact_lists WHERE owner_user_id=$1', [ownerUserId]);
    const total = Number(count.rows[0]?.total ?? 0);
    const result = await this.database.query<ContactListRow>(
      `SELECT ${listColumns},
         (SELECT count(*) FROM contact_list_memberships m WHERE m.owner_user_id=contact_lists.owner_user_id AND m.list_id=contact_lists.id)::int AS "memberCount",
         (SELECT count(*) FROM contact_list_memberships m JOIN contacts c ON c.id=m.contact_id AND c.owner_user_id=m.owner_user_id
           WHERE m.owner_user_id=contact_lists.owner_user_id AND m.list_id=contact_lists.id AND c.archived_at IS NULL)::int AS "activeMemberCount"
       FROM contact_lists WHERE owner_user_id=$1 ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
      [ownerUserId, query.limit, (query.page - 1) * query.limit],
    );
    return { data: result.rows, pagination: { page: query.page, limit: query.limit, total, pageCount: Math.ceil(total / query.limit) } };
  }

  async get(ownerUserId: string, id: string, query: ListContactMembersQueryDto = { page: 1, limit: 25 }) {
    const list = await this.findOwned(ownerUserId, id);
    const values: unknown[] = [ownerUserId, id];
    const filter = query.q?.trim() ? `AND (p.first_name ILIKE $3 OR p.last_name ILIKE $3 OR p.phone ILIKE $3 OR p.email ILIKE $3 OR concat_ws(' ',p.first_name,p.last_name) ILIKE $3)` : '';
    if (query.q?.trim()) values.push(`%${query.q.trim()}%`);
    const count = await this.database.query<{ total: string }>(
      `SELECT count(*) AS total FROM contact_list_memberships m JOIN contacts p
        ON p.id=m.contact_id AND p.owner_user_id=m.owner_user_id
       WHERE m.owner_user_id=$1 AND m.list_id=$2 ${filter}`, values,
    );
    const total = Number(count.rows[0]?.total ?? 0);
    values.push(query.limit, (query.page - 1) * query.limit);
    const contacts = await this.database.query(
      `SELECT p.id, p.first_name AS "firstName", p.last_name AS "lastName", p.phone, p.email,
         p.archived_at AS "archivedAt", m.created_at AS "addedAt"
       FROM contact_list_memberships m JOIN contacts p
         ON p.id=m.contact_id AND p.owner_user_id=m.owner_user_id
       WHERE m.owner_user_id=$1 AND m.list_id=$2 ${filter} ORDER BY m.created_at DESC, p.id
       LIMIT $${values.length - 1} OFFSET $${values.length}`, values,
    );
    return { ...list, contacts: contacts.rows, pagination: { page: query.page, limit: query.limit, total, pageCount: Math.ceil(total / query.limit) } };
  }

  async update(ownerUserId: string, id: string, dto: UpdateContactListDto) {
    try {
      const result = await this.database.query<ContactListRow>(
        `UPDATE contact_lists SET name=COALESCE($3,name), description=CASE WHEN $4 THEN $5 ELSE description END, updated_at=now()
         WHERE owner_user_id=$1 AND id=$2 RETURNING ${listColumns}`,
        [ownerUserId, id, dto.name, Object.prototype.hasOwnProperty.call(dto, 'description'), dto.description ?? null],
      );
      if (!result.rows[0]) throw new NotFoundException('Contact list not found.');
      return result.rows[0];
    } catch (error) {
      this.mapDuplicateName(error);
    }
  }

  async remove(ownerUserId: string, id: string) {
    const result = await this.database.query('DELETE FROM contact_lists WHERE owner_user_id=$1 AND id=$2', [ownerUserId, id]);
    if (!result.rowCount) throw new NotFoundException('Contact list not found.');
    return { deleted: true };
  }

  async addContact(ownerUserId: string, listId: string, contactId: string) {
    return this.database.transaction(async (client) => {
      await this.assertListOwned(client, ownerUserId, listId);
      await this.assertContactOwned(client, ownerUserId, contactId);
      try {
        const result = await client.query(
          `INSERT INTO contact_list_memberships (owner_user_id, list_id, contact_id)
           VALUES ($1,$2,$3) RETURNING id, list_id AS "listId", contact_id AS "contactId", created_at AS "createdAt"`,
          [ownerUserId, listId, contactId],
        );
        return result.rows[0];
      } catch (error) {
        if (this.pgCode(error) === '23505') throw new ConflictException('Contact is already in this list.');
        throw error;
      }
    });
  }

  async removeContact(ownerUserId: string, listId: string, contactId: string) {
    const result = await this.database.query(
      `DELETE FROM contact_list_memberships m USING contact_lists l, contacts c
       WHERE m.owner_user_id=$1 AND m.list_id=$2 AND m.contact_id=$3
         AND l.id=m.list_id AND l.owner_user_id=$1
         AND c.id=m.contact_id AND c.owner_user_id=$1`, [ownerUserId, listId, contactId],
    );
    if (!result.rowCount) throw new NotFoundException('Contact membership not found.');
    return { removed: true };
  }

  private async findOwned(ownerUserId: string, id: string) {
    const result = await this.database.query<ContactListRow>(
      `SELECT ${listColumns},
         (SELECT count(*) FROM contact_list_memberships m WHERE m.owner_user_id=contact_lists.owner_user_id AND m.list_id=contact_lists.id)::int AS "memberCount",
         (SELECT count(*) FROM contact_list_memberships m JOIN contacts c ON c.id=m.contact_id AND c.owner_user_id=m.owner_user_id
           WHERE m.owner_user_id=contact_lists.owner_user_id AND m.list_id=contact_lists.id AND c.archived_at IS NULL)::int AS "activeMemberCount"
       FROM contact_lists WHERE owner_user_id=$1 AND id=$2`, [ownerUserId, id],
    );
    if (!result.rows[0]) throw new NotFoundException('Contact list not found.');
    return result.rows[0];
  }

  private async assertListOwned(client: PoolClient, ownerUserId: string, id: string) {
    const result = await client.query('SELECT 1 FROM contact_lists WHERE id=$1 AND owner_user_id=$2 FOR UPDATE', [id, ownerUserId]);
    if (!result.rowCount) throw new NotFoundException('Contact list not found.');
  }

  private async assertContactOwned(client: PoolClient, ownerUserId: string, id: string) {
    const result = await client.query('SELECT 1 FROM contacts WHERE id=$1 AND owner_user_id=$2 FOR UPDATE', [id, ownerUserId]);
    if (!result.rowCount) throw new NotFoundException('Contact not found.');
  }

  private pgCode(error: unknown) {
    return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined;
  }

  private mapDuplicateName(error: unknown): never {
    if (this.pgCode(error) === '23505') throw new ConflictException('A contact list with that name already exists.');
    throw error;
  }
}
