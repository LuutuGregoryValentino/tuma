CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('user', 'admin');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT,
  auth_user_id TEXT,
  role user_role NOT NULL DEFAULT 'user',
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'suspended')),
  email_verified BOOLEAN,
  phone_verified BOOLEAN,
  business_identity_applicable BOOLEAN,
  business_identity_verified BOOLEAN,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_user_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'suspended'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS business_identity_applicable BOOLEAN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS business_identity_verified BOOLEAN;
CREATE UNIQUE INDEX IF NOT EXISTS users_auth_user_id_idx ON users(auth_user_id) WHERE auth_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_role_idx ON users(role);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  ip_address INET,
  user_agent TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_actor_created_idx ON audit_logs(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_action_created_idx ON audit_logs(action, created_at DESC);

CREATE TABLE IF NOT EXISTS contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_name TEXT,
  last_name TEXT,
  phone TEXT,
  normalized_phone TEXT,
  email TEXT,
  normalized_email TEXT,
  custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ,
  CONSTRAINT contacts_id_owner_unique UNIQUE (id, owner_user_id),
  CONSTRAINT contacts_has_contact_method CHECK (
    NULLIF(btrim(phone), '') IS NOT NULL OR NULLIF(btrim(email), '') IS NOT NULL
  ),
  CONSTRAINT contacts_custom_fields_object CHECK (jsonb_typeof(custom_fields) = 'object')
);

CREATE INDEX IF NOT EXISTS contacts_owner_created_idx ON contacts(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS contacts_owner_normalized_phone_idx ON contacts(owner_user_id, normalized_phone) WHERE normalized_phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS contacts_owner_normalized_email_idx ON contacts(owner_user_id, normalized_email) WHERE normalized_email IS NOT NULL;
CREATE INDEX IF NOT EXISTS contacts_owner_active_idx ON contacts(owner_user_id, id) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS contact_lists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT contact_lists_id_owner_unique UNIQUE (id, owner_user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS contact_lists_owner_name_unique
  ON contact_lists(owner_user_id, lower(btrim(name)));
CREATE INDEX IF NOT EXISTS contact_lists_owner_created_idx ON contact_lists(owner_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS contact_list_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  list_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT contact_list_memberships_contact_owner_fk
    FOREIGN KEY (contact_id, owner_user_id) REFERENCES contacts(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT contact_list_memberships_list_owner_fk
    FOREIGN KEY (list_id, owner_user_id) REFERENCES contact_lists(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT contact_list_memberships_unique UNIQUE (contact_id, list_id)
);

CREATE INDEX IF NOT EXISTS contact_list_memberships_list_created_idx
  ON contact_list_memberships(owner_user_id, list_id, created_at DESC);
CREATE INDEX IF NOT EXISTS contact_list_memberships_contact_idx
  ON contact_list_memberships(owner_user_id, contact_id);

CREATE TABLE IF NOT EXISTS contact_channel_consents (
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
  state TEXT NOT NULL DEFAULT 'unknown' CHECK (state IN ('unknown', 'opted_in', 'opted_out')),
  source TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (contact_id, channel)
);
ALTER TABLE contact_channel_consents ADD COLUMN IF NOT EXISTS date_obtained DATE;
ALTER TABLE contact_channel_consents ADD COLUMN IF NOT EXISTS purpose TEXT;
ALTER TABLE contact_channel_consents ADD COLUMN IF NOT EXISTS evidence JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence) = 'object');

CREATE TABLE IF NOT EXISTS contact_consent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
  event_type TEXT NOT NULL CHECK (event_type IN ('granted', 'withdrawn')),
  source TEXT NOT NULL CHECK (length(btrim(source)) > 0),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence) = 'object'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE contact_consent_events ADD COLUMN IF NOT EXISTS date_obtained DATE;
ALTER TABLE contact_consent_events ADD COLUMN IF NOT EXISTS purpose TEXT;
ALTER TABLE contact_consent_events ADD COLUMN IF NOT EXISTS recorded_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE contact_consent_events ADD COLUMN IF NOT EXISTS recorded_ip INET;
ALTER TABLE contact_consent_events ADD COLUMN IF NOT EXISTS recorded_at TIMESTAMPTZ;
UPDATE contact_consent_events SET recorded_at=occurred_at WHERE recorded_at IS NULL;
UPDATE contact_consent_events SET recorded_at=occurred_at
  WHERE recorded_by_user_id IS NULL AND recorded_at > occurred_at + interval '1 minute';
ALTER TABLE contact_consent_events ALTER COLUMN recorded_at SET DEFAULT now();
ALTER TABLE contact_consent_events ALTER COLUMN recorded_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS contact_consent_events_contact_channel_idx
  ON contact_consent_events(contact_id, channel, occurred_at DESC);

CREATE TABLE IF NOT EXISTS contact_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_filename TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count BETWEEN 0 AND 10000),
  status TEXT NOT NULL DEFAULT 'review' CHECK (status IN ('review', 'completed', 'cancelled')),
  headers JSONB NOT NULL CHECK (jsonb_typeof(headers) = 'array'),
  mappings JSONB NOT NULL CHECK (jsonb_typeof(mappings) = 'object'),
  staged_rows JSONB NOT NULL CHECK (jsonb_typeof(staged_rows) = 'array'),
  summary JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(summary) = 'object'),
  contact_list_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  CONSTRAINT contact_import_batches_id_owner_unique UNIQUE (id, owner_user_id),
  CONSTRAINT contact_import_batches_list_owner_fk
    FOREIGN KEY (contact_list_id, owner_user_id)
    REFERENCES contact_lists(id, owner_user_id) ON DELETE SET NULL (contact_list_id)
);

CREATE INDEX IF NOT EXISTS contact_import_batches_owner_created_idx
  ON contact_import_batches(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS contact_import_batches_owner_status_idx
  ON contact_import_batches(owner_user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  description TEXT,
  composition_brief TEXT NOT NULL DEFAULT '' CHECK (length(composition_brief) <= 3000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft')),
  risk_held BOOLEAN NOT NULL DEFAULT true,
  accountability_declaration JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(accountability_declaration) = 'object'),
  channels TEXT[] NOT NULL DEFAULT ARRAY[]::text[] CHECK (channels <@ ARRAY['sms','whatsapp','email']::text[]),
  audience_config JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(audience_config) = 'object'),
  audience_evaluated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT campaigns_id_owner_unique UNIQUE (id, owner_user_id)
);

CREATE INDEX IF NOT EXISTS campaigns_owner_updated_idx ON campaigns(owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS campaigns_owner_created_idx ON campaigns(owner_user_id, created_at DESC);
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS composition_brief TEXT NOT NULL DEFAULT '' CHECK (length(composition_brief) <= 3000);

CREATE TABLE IF NOT EXISTS campaign_messages (
  campaign_id UUID NOT NULL,
  owner_user_id UUID NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('sms','whatsapp','email')),
  subject TEXT,
  content TEXT NOT NULL DEFAULT '',
  ai_instructions TEXT NOT NULL DEFAULT '' CHECK (length(ai_instructions) <= 500),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, channel),
  CONSTRAINT campaign_messages_campaign_owner_fk
    FOREIGN KEY (campaign_id, owner_user_id) REFERENCES campaigns(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT campaign_messages_email_subject_check CHECK (channel = 'email' OR subject IS NULL)
);
ALTER TABLE campaign_messages ADD COLUMN IF NOT EXISTS ai_instructions TEXT NOT NULL DEFAULT '' CHECK (length(ai_instructions) <= 500);

CREATE TABLE IF NOT EXISTS campaign_recipients (
  campaign_id UUID NOT NULL,
  owner_user_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  eligible_channels TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  assigned_channels TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  channel_reasons JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(channel_reasons) = 'object'),
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, contact_id),
  CONSTRAINT campaign_recipients_campaign_owner_fk
    FOREIGN KEY (campaign_id, owner_user_id) REFERENCES campaigns(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT campaign_recipients_contact_owner_fk
    FOREIGN KEY (contact_id, owner_user_id) REFERENCES contacts(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT campaign_recipients_eligible_channels_check
    CHECK (eligible_channels <@ ARRAY['sms','whatsapp','email']::text[]),
  CONSTRAINT campaign_recipients_assigned_eligible_check
    CHECK (assigned_channels <@ eligible_channels)
);

CREATE INDEX IF NOT EXISTS campaign_recipients_owner_contact_idx
  ON campaign_recipients(owner_user_id, contact_id);

CREATE TABLE IF NOT EXISTS campaign_risk_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL,
  owner_user_id UUID NOT NULL,
  campaign_updated_at TIMESTAMPTZ NOT NULL,
  risk_score SMALLINT NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'additional_verification', 'manual_review', 'hold', 'restricted')),
  recommended_action TEXT NOT NULL CHECK (recommended_action IN ('allow', 'additional_verification', 'manual_review', 'hold_pending_investigation', 'resolve_restrictions')),
  flags JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(flags) = 'array'),
  rule_set_version TEXT NOT NULL,
  assessed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  assessment_status TEXT NOT NULL CHECK (assessment_status IN ('completed', 'restricted')),
  is_held BOOLEAN NOT NULL,
  CONSTRAINT campaign_risk_assessments_campaign_owner_fk
    FOREIGN KEY (campaign_id, owner_user_id) REFERENCES campaigns(id, owner_user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS campaign_risk_assessments_history_idx
  ON campaign_risk_assessments(owner_user_id, campaign_id, assessed_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS campaign_risk_assessments_held_idx
  ON campaign_risk_assessments(owner_user_id, is_held, assessed_at DESC);

ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS risk_held BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS accountability_declaration JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(accountability_declaration) = 'object');

CREATE TABLE IF NOT EXISTS campaign_sender_declarations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL,
  owner_user_id UUID NOT NULL,
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  campaign_updated_at TIMESTAMPTZ NOT NULL,
  declaration_version TEXT NOT NULL,
  declaration JSONB NOT NULL CHECK (jsonb_typeof(declaration) = 'object'),
  recorded_ip INET,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT campaign_sender_declarations_campaign_owner_fk
    FOREIGN KEY (campaign_id, owner_user_id) REFERENCES campaigns(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT campaign_sender_declarations_sender_owner_check CHECK (sender_user_id = owner_user_id)
);
CREATE INDEX IF NOT EXISTS campaign_sender_declarations_history_idx
  ON campaign_sender_declarations(owner_user_id, campaign_id, recorded_at DESC, id DESC);
ALTER TABLE campaign_risk_assessments ADD COLUMN IF NOT EXISTS sender_declaration_id UUID REFERENCES campaign_sender_declarations(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS abuse_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL,
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('sms','whatsapp','email')),
  category TEXT NOT NULL CHECK (category IN ('unsolicited_messaging','misleading_content','harassment','impersonation','other')),
  description TEXT CHECK (description IS NULL OR length(description) <= 2000),
  reporter_contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','investigating','resolved','dismissed')),
  decision TEXT CHECK (decision IS NULL OR decision IN ('confirmed','not_substantiated','inconclusive')),
  investigation_notes TEXT CHECK (investigation_notes IS NULL OR length(investigation_notes) <= 4000),
  reviewed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT abuse_reports_campaign_fk FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS abuse_reports_reporter_campaign_unique
  ON abuse_reports(campaign_id, reporter_contact_id) WHERE reporter_contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS abuse_reports_sender_status_created_idx
  ON abuse_reports(sender_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS abuse_reports_status_created_idx
  ON abuse_reports(status, created_at DESC);

CREATE TABLE IF NOT EXISTS contact_channel_suppressions (
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('sms','whatsapp','email')),
  source TEXT NOT NULL CHECK (source IN ('recipient_request','admin')),
  abuse_report_id UUID REFERENCES abuse_reports(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (contact_id, channel)
);

CREATE TABLE IF NOT EXISTS trust_safety_sender_review_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id UUID REFERENCES abuse_reports(id) ON DELETE SET NULL,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','cleared')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cleared_at TIMESTAMPTZ,
  cleared_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS trust_safety_sender_report_flag_unique
  ON trust_safety_sender_review_flags(sender_user_id, report_id) WHERE report_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS trust_safety_sender_flags_status_idx
  ON trust_safety_sender_review_flags(sender_user_id, status, created_at DESC);

-- SMS dispatch outbox. One row per campaign recipient prevents duplicate dispatches.
CREATE TABLE IF NOT EXISTS sms_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL,
  owner_user_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  channel TEXT NOT NULL DEFAULT 'sms' CHECK (channel IN ('sms','whatsapp','email')),
  destination TEXT NOT NULL CHECK ((channel='email' AND destination ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') OR (channel<>'email' AND destination ~ '^\+[1-9][0-9]{7,14}$')),
  subject TEXT,
  message_content TEXT NOT NULL CHECK (length(btrim(message_content)) BETWEEN 1 AND 100000),
  provider TEXT NOT NULL CHECK (provider IN ('twilio','meta_whatsapp','brevo','smtp2go')),
  provider_reference TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','delivered','failed','unknown','quota_exhausted')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  queued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sending_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sms_deliveries_campaign_recipient_channel_unique UNIQUE (campaign_id, contact_id, channel),
  CONSTRAINT sms_deliveries_campaign_owner_fk FOREIGN KEY (campaign_id, owner_user_id) REFERENCES campaigns(id, owner_user_id) ON DELETE RESTRICT,
  CONSTRAINT sms_deliveries_recipient_owner_fk FOREIGN KEY (contact_id, owner_user_id) REFERENCES contacts(id, owner_user_id) ON DELETE RESTRICT
);
ALTER TABLE sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_campaign_recipient_unique;
ALTER TABLE sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_campaign_recipient_channel_unique;
ALTER TABLE sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_channel_check;
ALTER TABLE sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_provider_check;
ALTER TABLE sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_destination_check;
ALTER TABLE sms_deliveries ADD CONSTRAINT sms_deliveries_campaign_recipient_channel_unique UNIQUE (campaign_id, contact_id, channel);
ALTER TABLE sms_deliveries ADD CONSTRAINT sms_deliveries_channel_check CHECK (channel IN ('sms','whatsapp','email'));
ALTER TABLE sms_deliveries ADD CONSTRAINT sms_deliveries_provider_check CHECK (provider IN ('twilio','meta_whatsapp','brevo','smtp2go'));
ALTER TABLE sms_deliveries ADD CONSTRAINT sms_deliveries_destination_check CHECK ((channel='email' AND destination ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') OR (channel<>'email' AND destination ~ '^\+[1-9][0-9]{7,14}$'));
ALTER TABLE sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_status_check;
ALTER TABLE sms_deliveries ADD CONSTRAINT sms_deliveries_status_check CHECK (status IN ('queued','sending','sent','delivered','failed','unknown','quota_exhausted'));
ALTER TABLE sms_deliveries ADD COLUMN IF NOT EXISTS subject TEXT;
ALTER TABLE sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_message_content_check;
ALTER TABLE sms_deliveries ADD CONSTRAINT sms_deliveries_message_content_check CHECK (length(btrim(message_content)) BETWEEN 1 AND 100000);
CREATE INDEX IF NOT EXISTS sms_deliveries_queue_idx ON sms_deliveries(next_attempt_at, queued_at) WHERE status='queued';
CREATE INDEX IF NOT EXISTS sms_deliveries_campaign_status_idx ON sms_deliveries(owner_user_id, campaign_id, status, queued_at DESC);
CREATE INDEX IF NOT EXISTS sms_deliveries_owner_queued_at_idx ON sms_deliveries(owner_user_id, queued_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS sms_deliveries_provider_reference_unique ON sms_deliveries(provider, provider_reference) WHERE provider_reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS sms_delivery_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id UUID NOT NULL REFERENCES sms_deliveries(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('queued','sending','sent','delivered','failed','unknown','retry_scheduled','quota_exhausted','provider_fallback')),
  provider_event_key TEXT,
  safe_detail TEXT CHECK (safe_detail IS NULL OR length(safe_detail) <= 500),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sms_delivery_events_provider_unique
  ON sms_delivery_events(delivery_id, provider_event_key) WHERE provider_event_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS sms_delivery_events_history_idx ON sms_delivery_events(delivery_id, occurred_at, id);
ALTER TABLE sms_delivery_events DROP CONSTRAINT IF EXISTS sms_delivery_events_event_type_check;
ALTER TABLE sms_delivery_events ADD CONSTRAINT sms_delivery_events_event_type_check CHECK (event_type IN ('queued','sending','sent','delivered','failed','unknown','retry_scheduled','quota_exhausted','provider_fallback'));

CREATE TABLE IF NOT EXISTS delivery_quota_counters (
  provider TEXT NOT NULL CHECK (provider IN ('brevo','smtp2go')),
  period_kind TEXT NOT NULL CHECK (period_kind IN ('day','hour','month')),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  quota_limit INTEGER NOT NULL CHECK (quota_limit > 0),
  submitted_count INTEGER NOT NULL DEFAULT 0 CHECK (submitted_count >= 0),
  reserved_count INTEGER NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, period_kind, period_start)
);
CREATE TABLE IF NOT EXISTS delivery_quota_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id UUID NOT NULL REFERENCES sms_deliveries(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('brevo','smtp2go')),
  period_kind TEXT NOT NULL CHECK (period_kind IN ('day','hour','month')),
  period_start TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('reserved','submitted','released','uncertain')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (provider, period_kind, period_start) REFERENCES delivery_quota_counters(provider,period_kind,period_start) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS delivery_quota_reservations_lookup_idx ON delivery_quota_reservations(provider,period_kind,period_start,state);
CREATE UNIQUE INDEX IF NOT EXISTS delivery_quota_reservations_delivery_period_unique
  ON delivery_quota_reservations(delivery_id,provider,period_kind,period_start);
