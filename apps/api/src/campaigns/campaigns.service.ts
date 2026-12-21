import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService } from '../database/database.service';
import { CampaignAudienceDto } from './campaign.dto';
import type { CampaignAudienceRuleDto, CampaignChannel, CampaignMessageDto, SaveCampaignDto } from './campaign.dto';

const allowedChannels = ['sms', 'whatsapp', 'email'] as const;
const campaignColumns = `id, owner_user_id AS "ownerUserId", name, description, status,
  composition_brief AS "compositionBrief", risk_held AS "riskHeld", accountability_declaration AS "accountability", channels, audience_config AS "audienceConfig", audience_evaluated_at AS "audienceEvaluatedAt",
  created_at AS "createdAt", updated_at AS "updatedAt"`;
type CampaignRow = {
  id: string; ownerUserId: string; name: string; description: string | null; compositionBrief: string; status: 'draft';
  channels: CampaignChannel[]; audienceConfig: CampaignAudienceDto; audienceEvaluatedAt: Date | null; riskHeld: boolean; accountability: Record<string, unknown>;
  createdAt: Date; updatedAt: Date;
};
type AudienceCandidate = {
  id: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null;
  normalizedPhone: string | null; normalizedEmail: string | null; customFields: Record<string, unknown>;
  consents: Record<string, string>;
  suppressions: Record<string, boolean>;
};
type CampaignRecipient = {
  contactId: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null;
  eligibleChannels: CampaignChannel[]; assignedChannels: CampaignChannel[]; channelReasons: Record<string, string[]>;
};
type Queryer = { query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }> };

function unique<T>(values: T[]) { return [...new Set(values)]; }

function validateChannels(channels: CampaignChannel[]) {
  if (new Set(channels).size !== channels.length) throw new BadRequestException('Choose each campaign channel only once.');
  if (channels.some((channel) => !allowedChannels.includes(channel))) throw new BadRequestException('Choose a supported campaign channel.');
}

export function summarizeCampaignRecipients(recipients: CampaignRecipient[], channels: CampaignChannel[]) {
  const eligiblePerChannel = Object.fromEntries(channels.map((channel) => [channel, recipients.filter((recipient) => recipient.eligibleChannels.includes(channel)).length]));
  const missingContactInfo = new Set<string>();
  const withoutConsent = new Set<string>();
  for (const recipient of recipients) {
    for (const reasons of Object.values(recipient.channelReasons)) {
      if (reasons.some((reason) => reason.startsWith('Missing ') || reason.startsWith('Invalid '))) missingContactInfo.add(recipient.contactId);
      if (reasons.some((reason) => reason.includes('consent'))) withoutConsent.add(recipient.contactId);
    }
  }
  return {
    selectedContacts: recipients.length,
    eligiblePerChannel,
    contactsMissingContactInformation: missingContactInfo.size,
    contactsWithoutRequiredConsent: withoutConsent.size,
    contactsWithNoEligibleChannel: recipients.filter((recipient) => recipient.eligibleChannels.length === 0).length,
    unassignedContacts: recipients.filter((recipient) => recipient.assignedChannels.length === 0).length,
    plannedChannelAssignments: recipients.reduce((count, recipient) => count + recipient.assignedChannels.length, 0),
  };
}

export function allocateCampaignRecipients(
  candidates: AudienceCandidate[], channels: CampaignChannel[], audience: CampaignAudienceDto,
): CampaignRecipient[] {
  const allocations: CampaignRecipient[] = [];
  const totals = new Map(channels.map((channel) => [channel, 0]));
  for (const contact of candidates) {
    const channelReasons: Record<string, string[]> = {};
    const eligibleChannels: CampaignChannel[] = [];
    for (const channel of channels) {
      const reasons: string[] = [];
      if (channel === 'email') {
        if (!contact.normalizedEmail || !isEmail(contact.normalizedEmail)) reasons.push('Missing a valid email address.');
      } else if (!contact.normalizedPhone) reasons.push('Missing a valid phone number.');
      if (contact.suppressions?.[channel]) reasons.push(`${channel} is suppressed for this recipient.`);
      if (contact.consents[channel] !== 'opted_in') {
        const state = contact.consents[channel] ?? 'unknown';
        reasons.push(state === 'opted_out' ? `${channel} consent was withdrawn.` : `${channel} consent is unknown.`);
      }
      if (reasons.length) channelReasons[channel] = reasons;
      else eligibleChannels.push(channel);
    }

    let assignedChannels: CampaignChannel[] = [];
    if (audience.distribution === 'all_channels') assignedChannels = [...eligibleChannels];
    else if (audience.distribution === 'manual') {
      const assigned = audience.assignments?.[contact.id];
      if (assigned && eligibleChannels.includes(assigned)) assignedChannels = [assigned];
    } else if (eligibleChannels.length) {
      const selected = [...eligibleChannels].sort((left, right) => (totals.get(left) ?? 0) - (totals.get(right) ?? 0) || channels.indexOf(left) - channels.indexOf(right))[0];
      assignedChannels = [selected];
    }
    for (const channel of assignedChannels) totals.set(channel, (totals.get(channel) ?? 0) + 1);
    allocations.push({
      contactId: contact.id, firstName: contact.firstName, lastName: contact.lastName, phone: contact.phone, email: contact.email,
      eligibleChannels, assignedChannels, channelReasons,
    });
  }
  return allocations;
}

@Injectable()
export class CampaignsService {
  constructor(private readonly database: DatabaseService) {}

  async list(ownerUserId: string, page: number, limit: number) {
    const count = await this.database.query<{ total: string }>('SELECT count(*) AS total FROM campaigns WHERE owner_user_id=$1', [ownerUserId]);
    const total = Number(count.rows[0]?.total ?? 0);
    const result = await this.database.query<CampaignRow & { recipientCount: number; assignedCount: number }>(
      `SELECT ${campaignColumns},
         (SELECT count(*)::int FROM campaign_recipients r WHERE r.owner_user_id=campaigns.owner_user_id AND r.campaign_id=campaigns.id) AS "recipientCount",
         (SELECT count(*)::int FROM campaign_recipients r WHERE r.owner_user_id=campaigns.owner_user_id AND r.campaign_id=campaigns.id AND cardinality(r.assigned_channels)>0) AS "assignedCount"
       FROM campaigns WHERE owner_user_id=$1 ORDER BY updated_at DESC, id DESC LIMIT $2 OFFSET $3`,
      [ownerUserId, limit, (page - 1) * limit],
    );
    return { data: result.rows, pagination: { page, limit, total, pageCount: Math.ceil(total / limit) } };
  }

  async create(ownerUserId: string, dto: SaveCampaignDto) {
    return this.database.transaction(async (client) => this.persistDraft(client, ownerUserId, null, dto));
  }

  async update(ownerUserId: string, id: string, dto: SaveCampaignDto) {
    return this.database.transaction(async (client) => {
      const owned = await client.query('SELECT id FROM campaigns WHERE id=$1 AND owner_user_id=$2 FOR UPDATE', [id, ownerUserId]);
      if (!owned.rowCount) throw new NotFoundException('Campaign not found.');
      return this.persistDraft(client, ownerUserId, id, dto);
    });
  }

  async get(ownerUserId: string, id: string) {
    const result = await this.database.query<CampaignRow>(`SELECT ${campaignColumns} FROM campaigns WHERE id=$1 AND owner_user_id=$2`, [id, ownerUserId]);
    if (!result.rows[0]) throw new NotFoundException('Campaign not found.');
    const campaign = result.rows[0];
    const [messageResult, recipientsResult] = await Promise.all([
      this.database.query<CampaignMessageDto & { updatedAt: Date }>(
        `SELECT channel, subject, content, ai_instructions AS "aiInstructions", updated_at AS "updatedAt" FROM campaign_messages WHERE campaign_id=$1 AND owner_user_id=$2 ORDER BY channel`, [id, ownerUserId],
      ),
      this.database.query<CampaignRecipient>(
        `SELECT r.contact_id AS "contactId", c.first_name AS "firstName", c.last_name AS "lastName", c.phone, c.email,
           r.eligible_channels AS "eligibleChannels", r.assigned_channels AS "assignedChannels", r.channel_reasons AS "channelReasons"
         FROM campaign_recipients r JOIN contacts c ON c.id=r.contact_id AND c.owner_user_id=r.owner_user_id
         WHERE r.campaign_id=$1 AND r.owner_user_id=$2 ORDER BY c.created_at, c.id`, [id, ownerUserId],
      ),
    ]);
    const recipients = recipientsResult.rows;
    return { ...campaign, messages: messageResult.rows, recipients, audienceSummary: summarizeCampaignRecipients(recipients, campaign.channels) };
  }

  async assertOwned(ownerUserId: string, id: string) {
    const result = await this.database.query('SELECT id FROM campaigns WHERE id=$1 AND owner_user_id=$2', [id, ownerUserId]);
    if (!result.rowCount) throw new NotFoundException('Campaign not found.');
  }

  async remove(ownerUserId: string, id: string) {
    const result = await this.database.query(
      `DELETE FROM campaigns c WHERE c.id=$1 AND c.owner_user_id=$2 AND c.status='draft'
       AND NOT EXISTS (SELECT 1 FROM sms_deliveries d WHERE d.campaign_id=c.id AND d.owner_user_id=c.owner_user_id) RETURNING c.id`, [id, ownerUserId]);
    if (!result.rowCount) {
      const dispatched = await this.database.query('SELECT 1 FROM sms_deliveries WHERE campaign_id=$1 AND owner_user_id=$2 LIMIT 1', [id, ownerUserId]);
      if (dispatched.rowCount) throw new ConflictException('A campaign with SMS delivery records cannot be deleted.');
    }
    if (!result.rowCount) throw new NotFoundException('Draft campaign not found.');
    return { deleted: true };
  }

  async previewAudience(ownerUserId: string, channels: CampaignChannel[], audience: CampaignAudienceDto) {
    validateChannels(channels);
    const normalizedAudience = this.normalizeAudience(audience, channels);
    const candidates = await this.resolveCandidates(this.database, ownerUserId, normalizedAudience);
    const recipients = allocateCampaignRecipients(candidates, channels, normalizedAudience);
    return { recipients, summary: summarizeCampaignRecipients(recipients, channels) };
  }

  async audienceFields(ownerUserId: string) {
    const result = await this.database.query<{ field: string }>(
      `SELECT DISTINCT key AS field FROM contacts c CROSS JOIN LATERAL jsonb_object_keys(c.custom_fields) AS fields(key)
       WHERE c.owner_user_id=$1 ORDER BY field LIMIT 100`, [ownerUserId],
    );
    return {
      standardFields: [
        { field: 'firstName', label: 'First name' }, { field: 'lastName', label: 'Last name' },
        { field: 'phone', label: 'Phone' }, { field: 'email', label: 'Email' },
      ],
      customFields: result.rows.map(({ field }) => field),
    };
  }

  private async persistDraft(client: PoolClient, ownerUserId: string, id: string | null, dto: SaveCampaignDto) {
    validateChannels(dto.channels ?? []);
    const channels = unique(dto.channels ?? []);
    const messages = this.normalizeMessages(dto.messages ?? [], channels);
    const audience = this.normalizeAudience(dto.audience ?? new CampaignAudienceDto(), channels);
    const candidates = await this.resolveCandidates(client, ownerUserId, audience);
    const recipients = allocateCampaignRecipients(candidates, channels, audience);
    this.validateAssignments(audience, recipients, channels);

    let campaignId = id;
    if (campaignId) {
      await client.query(
        `UPDATE campaigns SET name=$3, description=$4, composition_brief=$5, channels=$6, audience_config=$7, accountability_declaration=$8, risk_held=true,
           audience_evaluated_at=now(), updated_at=now() WHERE id=$1 AND owner_user_id=$2`,
        [campaignId, ownerUserId, dto.name, dto.description ?? null, dto.compositionBrief ?? '', channels, JSON.stringify(audience), JSON.stringify(dto.accountability ?? {})],
      );
      await client.query('DELETE FROM campaign_messages WHERE campaign_id=$1 AND owner_user_id=$2', [campaignId, ownerUserId]);
      await client.query('DELETE FROM campaign_recipients WHERE campaign_id=$1 AND owner_user_id=$2', [campaignId, ownerUserId]);
    } else {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO campaigns (owner_user_id, name, description, composition_brief, channels, audience_config, accountability_declaration, audience_evaluated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now()) RETURNING id`,
        [ownerUserId, dto.name, dto.description ?? null, dto.compositionBrief ?? '', channels, JSON.stringify(audience), JSON.stringify(dto.accountability ?? {})],
      );
      campaignId = inserted.rows[0].id;
    }

    for (const message of messages) {
      await client.query(
        `INSERT INTO campaign_messages (campaign_id, owner_user_id, channel, subject, content, ai_instructions)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [campaignId, ownerUserId, message.channel, message.channel === 'email' ? message.subject ?? '' : null, message.content, message.aiInstructions ?? ''],
      );
    }
    if (recipients.length) {
      const recipientJson = JSON.stringify(recipients.map((recipient) => ({
        contact_id: recipient.contactId, eligible_channels: recipient.eligibleChannels,
        assigned_channels: recipient.assignedChannels, channel_reasons: recipient.channelReasons,
      })));
      await client.query(
        `WITH rows AS (
           SELECT * FROM jsonb_to_recordset($3::jsonb) AS x(
             contact_id uuid, eligible_channels text[], assigned_channels text[], channel_reasons jsonb
           )
         )
         INSERT INTO campaign_recipients (campaign_id, owner_user_id, contact_id, eligible_channels, assigned_channels, channel_reasons)
         SELECT $1, $2, contact_id, eligible_channels, assigned_channels, channel_reasons FROM rows`,
        [campaignId, ownerUserId, recipientJson],
      );
    }
    return this.getWithClient(client, ownerUserId, campaignId!);
  }

  private async getWithClient(client: PoolClient, ownerUserId: string, id: string) {
    const result = await client.query<CampaignRow>(`SELECT ${campaignColumns} FROM campaigns WHERE id=$1 AND owner_user_id=$2`, [id, ownerUserId]);
    const campaign = result.rows[0];
    if (!campaign) throw new NotFoundException('Campaign not found.');
    const [messages, rows] = await Promise.all([
      client.query<CampaignMessageDto & { updatedAt: Date }>(`SELECT channel, subject, content, ai_instructions AS "aiInstructions", updated_at AS "updatedAt" FROM campaign_messages WHERE campaign_id=$1 AND owner_user_id=$2 ORDER BY channel`, [id, ownerUserId]),
      client.query<CampaignRecipient>(
        `SELECT r.contact_id AS "contactId", c.first_name AS "firstName", c.last_name AS "lastName", c.phone, c.email,
           r.eligible_channels AS "eligibleChannels", r.assigned_channels AS "assignedChannels", r.channel_reasons AS "channelReasons"
         FROM campaign_recipients r JOIN contacts c ON c.id=r.contact_id AND c.owner_user_id=r.owner_user_id
         WHERE r.campaign_id=$1 AND r.owner_user_id=$2 ORDER BY c.created_at, c.id`, [id, ownerUserId],
      ),
    ]);
    return { ...campaign, messages: messages.rows, recipients: rows.rows, audienceSummary: summarizeCampaignRecipients(rows.rows, campaign.channels) };
  }

  private normalizeMessages(messages: CampaignMessageDto[], channels: CampaignChannel[]) {
    const seen = new Set<CampaignChannel>();
    for (const message of messages) {
      if (!channels.includes(message.channel)) throw new BadRequestException('Message content was provided for a channel that is not selected.');
      if (seen.has(message.channel)) throw new BadRequestException('Provide one message per selected channel.');
      if (message.channel !== 'email' && message.subject) throw new BadRequestException('Only email messages have a subject.');
      seen.add(message.channel);
    }
    return channels.map((channel) => messages.find((message) => message.channel === channel) ?? { channel, content: '', subject: channel === 'email' ? '' : undefined, aiInstructions: '' });
  }

  private normalizeAudience(audience: CampaignAudienceDto, channels: CampaignChannel[]): CampaignAudienceDto {
    const normalized = {
      mode: audience.mode ?? 'manual', distribution: audience.distribution ?? 'even',
      contactIds: unique(audience.contactIds ?? []), listIds: unique(audience.listIds ?? []),
      rules: audience.rules ?? [], assignments: audience.assignments ?? {},
    } satisfies CampaignAudienceDto;
    if (normalized.mode === 'manual' && normalized.contactIds.length > 5000) throw new BadRequestException('Select no more than 5,000 contacts.');
    if (normalized.mode === 'lists' && normalized.listIds.length > 100) throw new BadRequestException('Select no more than 100 contact lists.');
    if (normalized.distribution === 'manual') {
      for (const [contactId, channel] of Object.entries(normalized.assignments)) {
        if (!/^[0-9a-f-]{36}$/i.test(contactId)) throw new BadRequestException('A manual assignment contains an invalid contact ID.');
        if (channel !== null && (!channels.includes(channel as CampaignChannel) || !allowedChannels.includes(channel as CampaignChannel))) {
          throw new BadRequestException('A manual assignment uses a channel that is not selected.');
        }
      }
    }
    for (const rule of normalized.rules) this.validateRule(rule);
    return normalized;
  }

  private validateRule(rule: CampaignAudienceRuleDto) {
    const standard = ['firstName', 'lastName', 'phone', 'email'];
    if (!standard.includes(rule.field) && !rule.field.startsWith('customFields.')) throw new BadRequestException('Choose an available contact field for each audience rule.');
    if (rule.field.startsWith('customFields.') && (!rule.field.slice('customFields.'.length).trim() || rule.field.length > 120)) throw new BadRequestException('Choose a valid custom contact field.');
    if ((rule.operator === 'equals' || rule.operator === 'contains') && !rule.value?.trim()) throw new BadRequestException('Enter a value for each audience rule.');
  }

  private validateAssignments(audience: CampaignAudienceDto, recipients: CampaignRecipient[], channels: CampaignChannel[]) {
    if (audience.distribution !== 'manual') return;
    const ids = new Set(recipients.map(({ contactId }) => contactId));
    for (const [contactId, channel] of Object.entries(audience.assignments ?? {})) {
      if (!ids.has(contactId)) throw new BadRequestException('A manual channel assignment does not belong to the selected audience.');
      if (channel !== null && !channels.includes(channel)) throw new BadRequestException('A manual assignment uses a channel that is not selected.');
    }
  }

  private async resolveCandidates(queryer: Queryer, ownerUserId: string, audience: CampaignAudienceDto) {
    const columns = `c.id, c.first_name AS "firstName", c.last_name AS "lastName", c.phone, c.email,
      c.normalized_phone AS "normalizedPhone", c.normalized_email AS "normalizedEmail", c.custom_fields AS "customFields",
      COALESCE((SELECT jsonb_object_agg(cons.channel, cons.state) FROM contact_channel_consents cons WHERE cons.contact_id=c.id), '{}'::jsonb) AS consents,
      COALESCE((SELECT jsonb_object_agg(suppression.channel, true) FROM contact_channel_suppressions suppression WHERE suppression.contact_id=c.id), '{}'::jsonb) AS suppressions`;
    let result: { rows: AudienceCandidate[] };
    if (audience.mode === 'manual') {
      if (!audience.contactIds?.length) return [];
      result = await queryer.query<AudienceCandidate>(
        `SELECT ${columns} FROM contacts c WHERE c.owner_user_id=$1 AND c.archived_at IS NULL AND c.id=ANY($2::uuid[])
         ORDER BY array_position($2::uuid[], c.id) LIMIT 5001`, [ownerUserId, audience.contactIds],
      );
    } else if (audience.mode === 'lists') {
      if (!audience.listIds?.length) return [];
      const owned = await queryer.query<{ id: string }>('SELECT id FROM contact_lists WHERE owner_user_id=$1 AND id=ANY($2::uuid[])', [ownerUserId, audience.listIds]);
      if (owned.rows.length !== audience.listIds.length) throw new NotFoundException('One or more contact lists were not found.');
      result = await queryer.query<AudienceCandidate>(
        `SELECT ${columns} FROM contacts c
         WHERE c.owner_user_id=$1 AND c.archived_at IS NULL
           AND EXISTS (SELECT 1 FROM contact_list_memberships m WHERE m.contact_id=c.id AND m.owner_user_id=c.owner_user_id AND m.list_id=ANY($2::uuid[]))
         ORDER BY c.created_at, c.id LIMIT 5001`, [ownerUserId, audience.listIds],
      );
    } else {
      if (!audience.rules?.length) return [];
      const values: unknown[] = [ownerUserId];
      const clauses: string[] = [];
      for (const rule of audience.rules) {
        let field: string;
        if (rule.field === 'firstName') field = 'c.first_name';
        else if (rule.field === 'lastName') field = 'c.last_name';
        else if (rule.field === 'phone') field = 'c.phone';
        else if (rule.field === 'email') field = 'c.email';
        else {
          values.push(rule.field.slice('customFields.'.length));
          field = `c.custom_fields ->> $${values.length}`;
        }
        if (rule.operator === 'exists') clauses.push(`(${field} IS NOT NULL AND btrim(${field}) <> '')`);
        else if (rule.operator === 'missing') clauses.push(`(${field} IS NULL OR btrim(${field}) = '')`);
        else {
          values.push(rule.value!.trim());
          const valueParam = `$${values.length}`;
          clauses.push(rule.operator === 'equals'
            ? `lower(${field})=lower(${valueParam})`
            : `strpos(lower(COALESCE(${field},'')), lower(${valueParam})) > 0`);
        }
      }
      result = await queryer.query<AudienceCandidate>(
        `SELECT ${columns} FROM contacts c WHERE c.owner_user_id=$1 AND c.archived_at IS NULL AND ${clauses.join(' AND ')}
         ORDER BY c.created_at, c.id LIMIT 5001`, values,
      );
    }
    if (result.rows.length > 5000) throw new BadRequestException('This audience is larger than the 5,000 contact draft limit. Narrow the selection and try again.');
    return result.rows;
  }
}
