'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';

type Channel = 'sms' | 'whatsapp' | 'email';
type Distribution = 'even' | 'all_channels' | 'manual';
type AudienceMode = 'manual' | 'lists' | 'rules';
type Rule = { field: string; operator: 'equals' | 'contains' | 'exists' | 'missing'; value: string };
type Audience = { mode: AudienceMode; distribution: Distribution; contactIds: string[]; listIds: string[]; rules: Rule[]; assignments: Record<string, Channel | null> };
type Message = { channel: Channel; subject?: string | null; content: string; aiInstructions?: string };
type EditableMessage = { subject: string; content: string; aiInstructions: string };
type Recipient = { contactId: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; eligibleChannels: Channel[]; assignedChannels: Channel[]; channelReasons: Record<string, string[]> };
type Summary = { selectedContacts: number; eligiblePerChannel: Partial<Record<Channel, number>>; contactsMissingContactInformation: number; contactsWithoutRequiredConsent: number; contactsWithNoEligibleChannel: number; unassignedContacts: number; plannedChannelAssignments: number };
type Accountability = { purpose: string; recipientRelationship: string; contactSource: string; lawfulBasisType: string; lawfulBasisExplanation: string; evidenceRetained: boolean | null; evidenceReference: string; unusualBasis: boolean; unusualSourceExplanation: string };
type DeclarationConfirmations = { lawfulBasisConfirmed: boolean; supportingRecordsConfirmed: boolean; withdrawalsRespectedConfirmed: boolean; informationAccurateConfirmed: boolean };
type Draft = { id: string; name: string; description: string | null; compositionBrief: string; status: 'draft'; riskHeld: boolean; accountability?: Partial<Accountability>; channels: Channel[]; audienceConfig: Audience; audienceSummary: Summary; recipients: Recipient[]; messages: Message[]; createdAt: string; updatedAt: string; recipientCount?: number; assignedCount?: number };
type RiskAssessment = { id: string; riskScore: number; riskLevel: 'low' | 'additional_verification' | 'manual_review' | 'hold' | 'restricted'; recommendedAction: 'allow' | 'additional_verification' | 'manual_review' | 'hold_pending_investigation' | 'resolve_restrictions'; flags: Array<{ code: string; points: number; explanation: string; hardRestriction: boolean }>; ruleSetVersion: string; assessmentStatus: 'completed' | 'restricted'; isHeld: boolean; assessedAt: string; isCurrent: boolean };
type Contact = { id: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; consents?: Record<string, string> };
type ContactList = { id: string; name: string; memberCount?: number };
type Page<T> = { data: T[]; pagination: { page: number; limit: number; total: number; pageCount: number } };
type ContactFields = { standardFields: Array<{ field: string; label: string }>; customFields: string[] };
type Form = { id?: string; name: string; description: string; compositionBrief: string; channels: Channel[]; messages: Record<Channel, EditableMessage>; audience: Audience; accountability: Accountability; confirmations: DeclarationConfirmations; summary: Summary | null; recipients: Recipient[] };
type AiAction = 'generate' | 'enhance' | 'regenerate';
type SmsPreview = { channelEnabled: boolean; messageValid: boolean; estimatedMessageCount: number; eligible: Array<{ contactId: string; name: string; destination: string | null }>; excluded: Array<{ contactId: string; name: string; destination: string | null; reasons: string[] }> };
type SmsProgress = { counts: Record<string, number>; deliveries: Array<{ id: string; status: string; provider: string; attemptCount: number; providerAccepted: boolean; queuedAt: string; sentAt: string | null; deliveredAt: string | null; failedAt: string | null }> };
const emailProgressCounts = (progress: SmsProgress | null) => {
  const counts = progress?.counts ?? {};
  return [
    ['queued', counts.queued ?? 0],
    ['submitted', (counts.sending ?? 0) + (counts.sent ?? 0)],
    ['delivered', counts.delivered ?? 0],
    ['failed', counts.failed ?? 0],
    ['quota exhausted', counts.quota_exhausted ?? 0],
    ['unknown', counts.unknown ?? 0],
  ] as const;
};

const channels: Array<{ id: Channel; name: string; detail: string }> = [
  { id: 'sms', name: 'SMS', detail: 'Text message' },
  { id: 'whatsapp', name: 'WhatsApp', detail: 'WhatsApp message' },
  { id: 'email', name: 'Email', detail: 'Email with subject and body' },
];
const blankAudience = (): Audience => ({ mode: 'manual', distribution: 'even', contactIds: [], listIds: [], rules: [], assignments: {} });
const blankMessage = (): EditableMessage => ({ subject: '', content: '', aiInstructions: '' });
const blankAccountability = (): Accountability => ({ purpose: '', recipientRelationship: '', contactSource: '', lawfulBasisType: '', lawfulBasisExplanation: '', evidenceRetained: null, evidenceReference: '', unusualBasis: false, unusualSourceExplanation: '' });
const blankConfirmations = (): DeclarationConfirmations => ({ lawfulBasisConfirmed: false, supportingRecordsConfirmed: false, withdrawalsRespectedConfirmed: false, informationAccurateConfirmed: false });
const blankForm = (): Form => ({ name: '', description: '', compositionBrief: '', channels: [], messages: { sms: blankMessage(), whatsapp: blankMessage(), email: blankMessage() }, audience: blankAudience(), accountability: blankAccountability(), confirmations: blankConfirmations(), summary: null, recipients: [] });

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
    throw new Error(Array.isArray(body?.message) ? body.message.join(' ') : body?.message || `Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

function displayName(contact: Pick<Contact, 'firstName' | 'lastName'>) {
  return [contact.firstName, contact.lastName].filter(Boolean).join(' ') || 'Unnamed contact';
}

function CampaignDialog({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return <div className="fixed inset-0 z-[80] overflow-y-auto bg-[#101828]/55 p-2 sm:p-5"><section role="dialog" aria-modal="true" aria-label="Campaign draft editor" className="mx-auto my-2 flex min-h-[calc(100vh-1rem)] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl sm:my-5 sm:min-h-[calc(100vh-2.5rem)]">{children}</section><button className="sr-only" onClick={onClose}>Close campaign editor</button></div>;
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl border border-[var(--border)] bg-white p-3"><p className="text-xs text-[var(--text-secondary)]">{label}</p><p className="mt-1 text-xl font-semibold text-[var(--brand-navy)]">{value}</p></div>;
}

function TrustSafetyReview({ assessment }: { assessment: RiskAssessment }) {
  const actionLabels: Record<RiskAssessment['recommendedAction'], string> = {
    allow: 'Low risk — allowed by this assessment',
    additional_verification: 'Additional verification required',
    manual_review: 'Manual review required',
    hold_pending_investigation: 'Hold pending investigation',
    resolve_restrictions: 'Resolve hard restrictions before dispatch',
  };
  const levelLabels: Record<RiskAssessment['riskLevel'], string> = {
    low: 'Low risk', additional_verification: 'Verification required', manual_review: 'Manual review', hold: 'Investigation hold', restricted: 'Restricted',
  };
  return <section aria-label="Trust and Safety campaign assessment" className="rounded-2xl border border-[var(--border)] p-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand-teal)]">Trust &amp; Safety</p><h4 className="mt-1 text-lg font-semibold text-[var(--brand-navy)]">Campaign risk assessment</h4><p className="mt-1 text-sm text-[var(--text-secondary)]">Rule set {assessment.ruleSetVersion} · {new Date(assessment.assessedAt).toLocaleString()}</p></div>
      <div className={`rounded-xl px-4 py-3 text-right ${assessment.isHeld ? 'bg-[#fffaeb]' : 'bg-[var(--brand-teal-soft)]'}`}><p className="text-2xl font-bold text-[var(--brand-navy)]">{assessment.riskScore}<span className="text-sm font-medium"> / 100</span></p><p className="text-xs font-semibold">{levelLabels[assessment.riskLevel]}</p></div>
    </div>
    <div className="mt-4 flex flex-wrap gap-2"><span className={`rounded-full px-3 py-1 text-xs font-semibold ${assessment.isHeld ? 'bg-[#fffaeb] text-[#93370d]' : 'bg-[#ecfdf3] text-[#067647]'}`}>{assessment.isHeld ? 'Held' : 'Not held'}</span><span className="rounded-full bg-[var(--surface-muted)] px-3 py-1 text-xs font-semibold text-[var(--text-secondary)]">{actionLabels[assessment.recommendedAction]}</span></div>
    <div className="mt-4"><h5 className="text-sm font-semibold text-[var(--text-primary)]">Triggered indicators</h5>{assessment.flags.length ? <ul className="mt-2 space-y-2">{assessment.flags.map((flag) => <li key={flag.code} className="flex items-start justify-between gap-3 rounded-lg bg-[var(--surface-page)] px-3 py-2.5 text-sm"><span><strong className="block">{flag.explanation}</strong>{flag.hardRestriction && <span className="mt-1 inline-block text-xs font-semibold text-[var(--status-error)]">Hard restriction</span>}</span><span className="shrink-0 text-xs font-semibold text-[var(--text-secondary)]">{flag.points ? `+${flag.points}` : 'Restriction'}</span></li>)}</ul> : <p className="mt-2 rounded-lg bg-[var(--surface-page)] p-3 text-sm text-[var(--text-secondary)]">No configured risk indicators were triggered. Existing consent and account restrictions still apply.</p>}</div>
    {!assessment.isCurrent && <p role="alert" className="mt-3 rounded-lg bg-[#fef3f2] p-3 text-sm text-[var(--status-error)]">This assessment is stale and cannot authorize dispatch. Reassess the saved campaign.</p>}
    <p className="mt-4 text-xs leading-5 text-[var(--text-secondary)]">A risk assessment never grants consent. A campaign is dispatch-authorized only while its current assessment allows it, the sender account is active, and all assigned contacts remain eligible.</p>
  </section>;
}

export function CampaignsWorkspace() {
  const [drafts, setDrafts] = useState<Page<Draft> | null>(null);
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<Form>(blankForm);
  const [step, setStep] = useState(0);
  const [lists, setLists] = useState<ContactList[]>([]);
  const [fields, setFields] = useState<ContactFields>({ standardFields: [], customFields: [] });
  const [contacts, setContacts] = useState<Page<Contact> | null>(null);
  const [contactSearchInput, setContactSearchInput] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [contactPage, setContactPage] = useState(1);
  const [recipientPage, setRecipientPage] = useState(1);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [aiProposals, setAiProposals] = useState<Partial<Record<Channel, EditableMessage>>>({});
  const [riskAssessment, setRiskAssessment] = useState<RiskAssessment | null>(null);
  const [assessmentBusy, setAssessmentBusy] = useState(false);
  const [smsPreview, setSmsPreview] = useState<SmsPreview | null>(null);
  const [smsProgress, setSmsProgress] = useState<SmsProgress | null>(null);
  const [whatsappPreview, setWhatsappPreview] = useState<SmsPreview | null>(null);
  const [whatsappProgress, setWhatsappProgress] = useState<SmsProgress | null>(null);
  const [emailPreview, setEmailPreview] = useState<SmsPreview | null>(null);
  const [emailProgress, setEmailProgress] = useState<SmsProgress | null>(null);
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [progressBusy, setProgressBusy] = useState(false);
  const openDraftFromReport = useRef<(id: string) => Promise<void>>(async () => {});

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const load = async () => {
      try {
        const result = await api<Page<Draft>>(`/api/internal/campaigns?page=${page}&limit=25`, { signal: controller.signal });
        if (active) { setDrafts(result); setError(''); }
      } catch (cause) { if (active && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load campaign drafts.'); }
      finally { if (active) setLoading(false); }
    };
    void load();
    return () => { active = false; controller.abort(); };
  }, [page, reloadKey]);
  useEffect(() => { const timer = setTimeout(() => { setContactSearch(contactSearchInput.trim()); setContactPage(1); }, 250); return () => clearTimeout(timer); }, [contactSearchInput]);
  useEffect(() => {
    if (!editorOpen || step !== 3 || form.audience.mode !== 'manual') return;
    const query = new URLSearchParams({ page: String(contactPage), limit: '25' });
    if (contactSearch) query.set('q', contactSearch);
    void api<Page<Contact>>(`/api/internal/contacts?${query}`).then(setContacts).catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not search contacts.'));
  }, [editorOpen, step, form.audience.mode, contactPage, contactSearch]);
  useEffect(() => {
    if (!editorOpen || step !== 4 || !form.id) return;
    let active = true;
    void Promise.all([
      api<SmsPreview>(`/api/internal/campaigns/${form.id}/sms/preview`),
      api<SmsProgress>(`/api/internal/campaigns/${form.id}/sms/progress`),
      form.channels.includes('whatsapp') ? api<SmsPreview>(`/api/internal/campaigns/${form.id}/sms/whatsapp/preview`) : Promise.resolve(null),
      form.channels.includes('whatsapp') ? api<SmsProgress>(`/api/internal/campaigns/${form.id}/sms/whatsapp/progress`) : Promise.resolve(null),
      form.channels.includes('email') ? api<SmsPreview>(`/api/internal/campaigns/${form.id}/sms/email/preview`) : Promise.resolve(null),
      form.channels.includes('email') ? api<SmsProgress>(`/api/internal/campaigns/${form.id}/sms/email/progress`) : Promise.resolve(null),
      api<{ assessment: RiskAssessment | null; campaignHeld: boolean }>(`/api/internal/campaigns/${form.id}/risk-assessments/latest`),
    ]).then(([preview, progress, waPreview, waProgress, mailPreview, mailProgress, latest]) => { if (active) { setSmsPreview(preview); setSmsProgress(progress); setWhatsappPreview(waPreview); setWhatsappProgress(waProgress); setEmailPreview(mailPreview); setEmailProgress(mailProgress); if (latest.assessment) setRiskAssessment({ ...latest.assessment, isCurrent: latest.assessment.isCurrent }); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load SMS delivery review.'); });
    return () => { active = false; };
  }, [editorOpen, step, form.id, form.channels, reloadKey]);

  const audiencePages = Math.max(1, Math.ceil(form.recipients.length / 25));
  const displayedRecipients = useMemo(() => form.recipients.slice((recipientPage - 1) * 25, recipientPage * 25), [form.recipients, recipientPage]);
  const allCurrentContactsSelected = Boolean(contacts?.data.length && contacts.data.every((contact) => form.audience.contactIds.includes(contact.id)));
  const selectedChannels = form.channels;
  const declarationConfirmed = Object.values(form.confirmations).every(Boolean);

  function toggleVisibleContacts() {
    const visibleIds = contacts?.data.map((contact) => contact.id) ?? [];
    const contactIds = allCurrentContactsSelected
      ? form.audience.contactIds.filter((id) => !visibleIds.includes(id))
      : [...new Set([...form.audience.contactIds, ...visibleIds])].slice(0, 5000);
    updateAudience({ contactIds });
  }

  const loadSupportData = useCallback(async () => {
    const [listResult, fieldResult] = await Promise.all([
      api<Page<ContactList>>('/api/internal/contacts/contact-lists?page=1&limit=100'),
      api<ContactFields>('/api/internal/campaigns/audience-fields'),
    ]);
    setLists(listResult.data); setFields(fieldResult);
  }, []);

  async function openNew() {
    setError(''); setNotice(''); setForm(blankForm()); setStep(0); setContacts(null); setContactSearchInput(''); setContactSearch(''); setContactPage(1); setRecipientPage(1);
    setAiProposals({}); setRiskAssessment(null);
    setEditorOpen(true);
    try { await loadSupportData(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load campaign setup data.'); }
  }

  const openDraft = useCallback(async (id: string) => {
    setError(''); setNotice(''); setRiskAssessment(null); setEditorOpen(true); setSaving(true);
    try {
      const [draft] = await Promise.all([api<Draft>(`/api/internal/campaigns/${id}`), loadSupportData()]);
      const messages = { sms: blankMessage(), whatsapp: blankMessage(), email: blankMessage() };
      for (const message of draft.messages) messages[message.channel] = { subject: message.subject ?? '', content: message.content ?? '', aiInstructions: message.aiInstructions ?? '' };
      const audience = draft.audienceConfig ?? blankAudience();
      setForm({ id: draft.id, name: draft.name, description: draft.description ?? '', compositionBrief: draft.compositionBrief ?? '', channels: draft.channels, messages, audience: { ...blankAudience(), ...audience }, accountability: { ...blankAccountability(), ...(draft.accountability ?? {}) }, confirmations: blankConfirmations(), summary: draft.audienceSummary, recipients: draft.recipients });
      setAiProposals({});
      setStep(0); setRecipientPage(1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not open this campaign draft.'); setEditorOpen(false); }
    finally { setSaving(false); }
  }, [loadSupportData]);

  useEffect(() => { openDraftFromReport.current = openDraft; }, [openDraft]);
  useEffect(() => {
    if (!drafts || loading) return;
    const campaignId = new URLSearchParams(window.location.search).get('open');
    if (!campaignId) return;
    window.history.replaceState(null, '', '/campaigns');
    void openDraftFromReport.current(campaignId);
  }, [drafts, loading]);

  function payload() {
    return {
      name: form.name.trim(), description: form.description.trim() || null, compositionBrief: form.compositionBrief,
      channels: form.channels,
      accountability: form.accountability,
      messages: form.channels.map((channel) => ({ channel, content: form.messages[channel].content, aiInstructions: form.messages[channel].aiInstructions, ...(channel === 'email' ? { subject: form.messages.email.subject } : {}) })),
      audience: form.audience,
    };
  }

  async function composeWithAi(action: AiAction, channel?: Channel) {
    if (!form.compositionBrief.trim()) { setError('Add a campaign brief before using AI composition.'); return; }
    if (!form.channels.length) { setError('Select at least one channel before using AI composition.'); return; }
    if (action !== 'generate' && !channel) return;
    setAiBusy(channel ? `${action}:${channel}` : action); setError('');
    try {
      const result = await api<{ messages: Array<{ channel: Channel; subject?: string; content: string }> }>('/api/internal/campaigns/compose', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action, ...(form.id ? { campaignId: form.id } : {}), brief: form.compositionBrief,
          channels: form.channels, ...(!channel ? { channelInstructions: Object.fromEntries(form.channels.map((selected) => [selected, form.messages[selected].aiInstructions])) } : {}), ...(channel ? {
            channel,
            instruction: form.messages[channel].aiInstructions,
            currentMessage: { subject: form.messages[channel].subject, content: form.messages[channel].content },
          } : {}),
        }),
      });
      if (action === 'enhance' && channel) {
        const proposed = result.messages.find((message) => message.channel === channel);
        if (!proposed) throw new Error('The AI response did not include an improved message. Please retry.');
        setAiProposals((current) => ({ ...current, [channel]: { subject: proposed.subject ?? '', content: proposed.content, aiInstructions: form.messages[channel].aiInstructions } }));
      } else {
        setForm((current) => ({
          ...current,
          messages: result.messages.reduce((next, message) => ({
            ...next,
            [message.channel]: { ...next[message.channel], content: message.content, ...(message.channel === 'email' ? { subject: message.subject ?? '' } : {}) },
          }), current.messages),
        }));
        if (channel) setAiProposals((current) => ({ ...current, [channel]: undefined }));
        else setAiProposals({});
      }
      setNotice(action === 'enhance' ? 'AI suggestion ready. Review it before accepting.' : action === 'generate' ? 'AI drafts generated. Review and edit each message before saving.' : `${channel?.toUpperCase()} message regenerated. Review and edit it before saving.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'AI composition failed. You can continue writing manually.');
    } finally { setAiBusy(null); }
  }

  function acceptAiProposal(channel: Channel) {
    const proposal = aiProposals[channel];
    if (!proposal) return;
    setForm((current) => ({ ...current, messages: { ...current.messages, [channel]: { ...current.messages[channel], content: proposal.content, ...(channel === 'email' ? { subject: proposal.subject } : {}) } } }));
    setAiProposals((current) => ({ ...current, [channel]: undefined }));
    setNotice(`${channel.toUpperCase()} suggestion accepted. You can continue editing it.`);
  }

  function updateMessage(channel: Channel, change: Partial<EditableMessage>) {
    setForm((current) => ({ ...current, messages: { ...current.messages, [channel]: { ...current.messages[channel], ...change } } }));
    setAiProposals((current) => ({ ...current, [channel]: undefined }));
  }

  async function saveDraft() {
    if (!form.name.trim()) { setError('Enter a campaign name before saving.'); setStep(0); return false; }
    setSaving(true); setError('');
    try {
      const saved = await api<Draft>(form.id ? `/api/internal/campaigns/${form.id}` : '/api/internal/campaigns', {
        method: form.id ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload()),
      });
      setForm((current) => ({ ...current, id: saved.id, summary: saved.audienceSummary, recipients: saved.recipients }));
      setRiskAssessment(null);
      setReloadKey((key) => key + 1);
      setNotice('Draft saved. No messages have been sent.');
      return saved;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save this campaign.'); return null; }
    finally { setSaving(false); }
  }

  async function continueTo(nextStep: number) {
    if (nextStep === 1 && !form.name.trim()) { setError('Enter a campaign name to continue.'); setStep(0); return; }
    if (nextStep === 2 && form.channels.length === 0) { setError('Select at least one channel to compose a message.'); setStep(1); return; }
    if (nextStep === 4 && !form.name.trim()) { setError('Enter a campaign name before reviewing this campaign.'); setStep(0); return; }
    if (form.name.trim()) {
      const saved = await saveDraft();
      if (!saved) return;
      if (nextStep === 4) setRiskAssessment(null);
    }
    setStep(nextStep); setError('');
  }

  async function confirmAccountabilityAndAssess() {
    if (!form.id) { setError('Save this campaign before recording its declaration.'); return; }
    setAssessmentBusy(true); setError(''); setRiskAssessment(null);
    try {
      const saved = await saveDraft();
      if (!saved) return;
      await api(`/api/internal/campaigns/${saved.id}/risk-assessments/declarations`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form.confirmations),
      });
      const assessment = await api<RiskAssessment>(`/api/internal/campaigns/${saved.id}/risk-assessments`, { method: 'POST' });
      setRiskAssessment({ ...assessment, isCurrent: true });
      if (saved.channels.includes('sms')) { const [preview, progress] = await Promise.all([api<SmsPreview>(`/api/internal/campaigns/${saved.id}/sms/preview`), api<SmsProgress>(`/api/internal/campaigns/${saved.id}/sms/progress`)]); setSmsPreview(preview); setSmsProgress(progress); }
      if (saved.channels.includes('whatsapp')) { const [preview, progress] = await Promise.all([api<SmsPreview>(`/api/internal/campaigns/${saved.id}/sms/whatsapp/preview`), api<SmsProgress>(`/api/internal/campaigns/${saved.id}/sms/whatsapp/progress`)]); setWhatsappPreview(preview); setWhatsappProgress(progress); }
      if (saved.channels.includes('email')) { const [preview, progress] = await Promise.all([api<SmsPreview>(`/api/internal/campaigns/${saved.id}/sms/email/preview`), api<SmsProgress>(`/api/internal/campaigns/${saved.id}/sms/email/progress`)]); setEmailPreview(preview); setEmailProgress(progress); }
      setNotice('Sender declaration recorded and campaign assessed. This does not send messages or establish consent for any contact.');
    } catch (cause) {
      setError(cause instanceof Error ? `Review could not be completed: ${cause.message}` : 'Review could not be completed.');
    } finally { setAssessmentBusy(false); }
  }

  async function dispatchSms() {
    if (!form.id || !smsPreview) return;
    if (!window.confirm(`Queue ${smsPreview.estimatedMessageCount} SMS message(s) for delivery? This action cannot be undone.`)) return;
    setDispatchBusy(true); setError('');
    try {
      const result = await api<{ queued: number; excluded: Array<{ contactId: string; reasons: string[] }> }>(`/api/internal/campaigns/${form.id}/sms/dispatch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: true }) });
      const progress = await api<SmsProgress>(`/api/internal/campaigns/${form.id}/sms/progress`);
      setSmsProgress(progress); setNotice(`${result.queued} SMS message(s) queued. Delivery is asynchronous; queued does not mean sent or delivered.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'SMS dispatch could not be queued.'); }
    finally { setDispatchBusy(false); }
  }

  async function dispatchWhatsApp() {
    if (!form.id || !whatsappPreview) return;
    if (!window.confirm(`Queue ${whatsappPreview.estimatedMessageCount} WhatsApp message(s) for delivery? This action cannot be undone.`)) return;
    setDispatchBusy(true); setError('');
    try {
      const result = await api<{ queued: number }>(`/api/internal/campaigns/${form.id}/sms/whatsapp/dispatch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: true }) });
      setWhatsappProgress(await api<SmsProgress>(`/api/internal/campaigns/${form.id}/sms/whatsapp/progress`));
      setNotice(`${result.queued} WhatsApp message(s) queued. Delivery is asynchronous.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'WhatsApp dispatch could not be queued.'); }
    finally { setDispatchBusy(false); }
  }

  async function dispatchEmail() {
    if (!form.id || !emailPreview) return;
    if (!window.confirm(`Queue ${emailPreview.estimatedMessageCount} email(s) for delivery? Provider routing and fallback happen automatically.`)) return;
    setDispatchBusy(true); setError('');
    try {
      const result = await api<{ queued:number }>(`/api/internal/campaigns/${form.id}/sms/email/dispatch`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({confirmed:true}) });
      setEmailProgress(await api<SmsProgress>(`/api/internal/campaigns/${form.id}/sms/email/progress`));
      setNotice(`${result.queued} email(s) queued. Brevo is attempted first; SMTP2GO is used only on confirmed Brevo quota exhaustion.`);
    } catch(cause) { setError(cause instanceof Error ? cause.message : 'Email dispatch could not be queued.'); }
    finally { setDispatchBusy(false); }
  }

  async function refreshSmsProgress() {
    if (!form.id) return;
    setProgressBusy(true);
    try { setSmsProgress(await api<SmsProgress>(`/api/internal/campaigns/${form.id}/sms/progress`)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not refresh SMS delivery progress.'); }
    finally { setProgressBusy(false); }
  }

  async function refreshAudiencePreview(save = false) {
    if (!form.channels.length) { setError('Select at least one channel before previewing eligibility.'); return; }
    setPreviewBusy(true); setError('');
    try {
      if (save) {
        await saveDraft();
      } else {
        const result = await api<{ recipients: Recipient[]; summary: Summary }>('/api/internal/campaigns/audience-preview', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channels: form.channels, audience: form.audience }),
        });
        setForm((current) => ({ ...current, recipients: result.recipients, summary: result.summary }));
      }
      setRecipientPage(1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not preview campaign eligibility.'); }
    finally { setPreviewBusy(false); }
  }

  function updateAudience(change: Partial<Audience>) {
    const onlyAssignments = Object.keys(change).every((key) => key === 'assignments');
    setForm((current) => ({ ...current, audience: { ...current.audience, ...change, ...(!onlyAssignments ? { assignments: {} } : {}) }, summary: onlyAssignments ? current.summary : null, recipients: onlyAssignments ? current.recipients : [] }));
  }

  async function deleteDraft(draft: Draft) {
    if (!window.confirm(`Delete “${draft.name}”? This permanently removes the draft and its saved audience plan. No messages have been sent.`)) return;
    setError('');
    try { await api(`/api/internal/campaigns/${draft.id}`, { method: 'DELETE' }); setReloadKey((key) => key + 1); setNotice('Draft deleted.'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not delete the draft.'); }
  }

  const steps = ['Details', 'Channels', 'Messages', 'Recipients', 'Review'];
  const summary = form.summary;
  const messageWarnings = selectedChannels.filter((channel) => !form.messages[channel].content.trim());

  return <div className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[.15em] text-[var(--brand-teal)]">Workspace</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--brand-navy)]">Campaigns</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">Plan messages, choose an audience and review draft eligibility.</p></div><button onClick={() => void openNew()} className="primary-button"><Icon name="plus" size={17} />Create campaign</button></div>
    {error && !editorOpen && <div role="alert" className="rounded-xl border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-sm text-[var(--status-error)]">{error}</div>}{notice && !editorOpen && <div role="status" className="rounded-xl border border-[#abefc6] bg-[#ecfdf3] px-4 py-3 text-sm text-[var(--status-success)]">{notice}</div>}
    <section className="card overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4"><div><h2 className="font-semibold text-[var(--text-primary)]">Campaign drafts</h2><p className="mt-1 text-xs text-[var(--text-secondary)]">Drafts are saved for planning. SMS can be queued after final review and authorization.</p></div><span className="rounded-full bg-[var(--surface-muted)] px-3 py-1 text-xs font-semibold text-[var(--text-secondary)]">{drafts?.pagination.total ?? 0} drafts</span></div>
      {error && !editorOpen && <p role="alert" className="border-b border-[var(--border)] bg-[#fef3f2] px-5 py-3 text-sm text-[var(--status-error)]">{error}</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-[var(--surface-page)] text-xs text-[var(--text-secondary)]"><tr><th className="px-5 py-3">Campaign</th><th className="px-5 py-3">Channels</th><th className="px-5 py-3">Audience</th><th className="px-5 py-3">Updated</th><th className="px-5 py-3">Status</th><th className="px-5 py-3">Actions</th></tr></thead><tbody>{drafts?.data.map((draft) => <tr key={draft.id} className="border-t border-[var(--border)]"><td className="px-5 py-4"><button onClick={() => void openDraft(draft.id)} className="font-semibold text-[var(--brand-teal)] hover:underline">{draft.name}</button>{draft.description && <p className="mt-1 max-w-md truncate text-xs text-[var(--text-secondary)]">{draft.description}</p>}</td><td className="px-5 py-4">{draft.channels.length ? draft.channels.map((channel) => channel.toUpperCase()).join(' · ') : 'Not selected'}</td><td className="px-5 py-4">{draft.recipientCount ?? 0} selected · {draft.assignedCount ?? 0} allocated</td><td className="whitespace-nowrap px-5 py-4 text-xs text-[var(--text-secondary)]">{new Date(draft.updatedAt).toLocaleString()}</td><td className="px-5 py-4"><span className="rounded-full bg-[var(--brand-teal-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--brand-teal)]">{draft.riskHeld ? 'Assessment required / held' : 'Low risk · not held'}</span></td><td className="px-5 py-4"><div className="flex gap-3"><button onClick={() => void openDraft(draft.id)} className="text-xs font-semibold text-[var(--brand-teal)]">Edit</button><button onClick={() => void deleteDraft(draft)} className="text-xs font-semibold text-[var(--status-error)]">Delete</button></div></td></tr>)}</tbody></table>{loading && <p className="p-10 text-center text-sm text-[var(--text-secondary)]">Loading campaign drafts…</p>}{!loading && drafts?.data.length === 0 && <div className="p-12 text-center"><span className="mx-auto grid size-12 place-items-center rounded-2xl bg-[var(--brand-teal-soft)] text-[var(--brand-teal)]"><Icon name="campaigns" /></span><p className="mt-4 font-semibold text-[var(--text-primary)]">No campaign drafts yet</p><p className="mt-1 text-sm text-[var(--text-secondary)]">Create a draft to compose channel messages and plan an audience.</p></div>}{drafts && drafts.pagination.pageCount > 1 && <div className="flex items-center justify-between border-t border-[var(--border)] px-5 py-3 text-xs"><span>Page {page} of {drafts.pagination.pageCount}</span><div className="flex gap-2"><button className="secondary-button px-3 py-2 text-xs" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className="secondary-button px-3 py-2 text-xs" disabled={page >= drafts.pagination.pageCount} onClick={() => setPage(page + 1)}>Next</button></div></div>}</div>
    </section>

    {editorOpen && <CampaignDialog onClose={() => setEditorOpen(false)}>
      <header className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4 sm:px-7"><div><p className="text-xs font-semibold uppercase tracking-[.14em] text-[var(--brand-teal)]">Campaign draft</p><h2 className="mt-1 text-xl font-semibold text-[var(--brand-navy)]">{form.id ? 'Edit campaign' : 'Create campaign'}</h2></div><button onClick={() => setEditorOpen(false)} disabled={saving} className="grid size-9 place-items-center rounded-xl border border-[var(--border)] text-[var(--text-secondary)]" aria-label="Close editor"><Icon name="close" size={18} /></button></header>
      <nav aria-label="Campaign stages" className="overflow-x-auto border-b border-[var(--border)] px-5 sm:px-7"><ol className="flex min-w-[640px]">{steps.map((label, index) => <li key={label} className="flex-1"><button disabled={index > step || saving} onClick={() => setStep(index)} className={`flex w-full items-center gap-2 border-b-2 py-4 text-xs font-semibold ${step === index ? 'border-[var(--brand-teal)] text-[var(--brand-teal)]' : 'border-transparent text-[var(--text-secondary)]'}`}><span className={`grid size-6 place-items-center rounded-full ${index <= step ? 'bg-[var(--brand-teal)] text-white' : 'bg-[var(--surface-muted)]'}`}>{index + 1}</span>{label}</button></li>)}</ol></nav>
      <main className="flex-1 overflow-y-auto px-5 py-6 sm:px-7 sm:py-8">
        {error && <p role="alert" className="mb-5 rounded-lg bg-[#fef3f2] p-3 text-sm text-[var(--status-error)]">{error}</p>}{notice && <p role="status" className="mb-5 rounded-lg bg-[#ecfdf3] p-3 text-sm text-[var(--status-success)]">{notice}</p>}
        {step === 0 && <div className="mx-auto max-w-2xl"><h3 className="text-lg font-semibold text-[var(--brand-navy)]">Campaign details</h3><p className="mt-1 text-sm text-[var(--text-secondary)]">Start with a name. You can save an incomplete draft and finish it later.</p><div className="mt-6 space-y-4"><label className="block text-sm font-semibold">Campaign name<input className="field mt-1.5" maxLength={100} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="For example, November customer update" /></label><label className="block text-sm font-semibold">Description <span className="font-normal text-[var(--text-secondary)]">(optional)</span><textarea className="field mt-1.5 min-h-28" maxLength={1000} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="What is this campaign for?" /></label></div></div>}
        {step === 1 && <div className="mx-auto max-w-3xl"><h3 className="text-lg font-semibold text-[var(--brand-navy)]">Select channels</h3><p className="mt-1 text-sm text-[var(--text-secondary)]">Choose one or more channels. Consent and destination information are checked for each recipient.</p><div className="mt-5 grid gap-3 md:grid-cols-3">{channels.map((channel) => <button key={channel.id} type="button" aria-pressed={form.channels.includes(channel.id)} onClick={() => setForm((current) => ({ ...current, channels: current.channels.includes(channel.id) ? current.channels.filter((item) => item !== channel.id) : [...current.channels, channel.id] }))} className={`rounded-2xl border p-5 text-left transition ${form.channels.includes(channel.id) ? 'border-[var(--brand-teal)] bg-[var(--brand-teal-soft)]' : 'border-[var(--border)] hover:border-[var(--brand-teal)]'}`}><span className="flex items-center justify-between"><strong className="text-[var(--brand-navy)]">{channel.name}</strong><span className={`grid size-5 place-items-center rounded-full border text-xs ${form.channels.includes(channel.id) ? 'border-[var(--brand-teal)] bg-[var(--brand-teal)] text-white' : 'border-[var(--border)]'}`}>{form.channels.includes(channel.id) ? '✓' : ''}</span></span><span className="mt-2 block text-xs text-[var(--text-secondary)]">{channel.detail}</span></button>)}</div>{form.channels.length === 0 && <p className="mt-4 rounded-lg bg-[var(--surface-page)] p-3 text-sm text-[var(--text-secondary)]">No channels selected. You can save this as an incomplete draft.</p>}</div>}
        {step === 2 && <div className="mx-auto max-w-3xl">
          <h3 className="text-lg font-semibold text-[var(--brand-navy)]">Compose channel messages</h3>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">Write messages manually or use AI suggestions. Every message remains editable; this draft will not send.</p>
          <section className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface-page)] p-4 sm:p-5">
            <label className="block text-sm font-semibold text-[var(--text-primary)]">Campaign brief for AI composition
              <textarea className="field mt-1.5 min-h-28 bg-white" maxLength={3000} value={form.compositionBrief} onChange={(event) => setForm((current) => ({ ...current, compositionBrief: event.target.value }))} placeholder="What are you announcing? Who is it for? Include confirmed dates, locations, instructions, and the tone you want." />
            </label>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-xl text-xs leading-5 text-[var(--text-secondary)]">AI uses only this brief and your messages. Check factual details before saving; do not include private contact data.</p>
              <button type="button" className="primary-button" disabled={!form.channels.length || Boolean(aiBusy)} onClick={() => void composeWithAi('generate')}>{aiBusy === 'generate' ? 'Generating…' : 'Generate with AI'}</button>
            </div>
          </section>
          {form.channels.length === 0 ? <p className="mt-5 rounded-xl bg-[var(--surface-page)] p-5 text-sm text-[var(--text-secondary)]">Select a channel in the previous stage to add a message.</p> : <div className="mt-5 space-y-5">
            {form.channels.map((channel) => <section key={channel} className="rounded-2xl border border-[var(--border)] p-4 sm:p-5">
              <div className="flex items-center justify-between"><h4 className="font-semibold text-[var(--brand-navy)]">{channel === 'sms' ? 'SMS message' : channel === 'whatsapp' ? 'WhatsApp message' : 'Email message'}</h4><span className="rounded-full bg-[var(--surface-muted)] px-2.5 py-1 text-[10px] font-semibold uppercase text-[var(--text-secondary)]">{channel}</span></div>
              {channel === 'email' && <label className="mt-4 block text-sm font-semibold">Subject<input className="field mt-1.5" maxLength={200} value={form.messages.email.subject} onChange={(event) => updateMessage('email', { subject: event.target.value })} placeholder="Email subject" /></label>}
              <label className="mt-4 block text-sm font-semibold">Message<textarea className="field mt-1.5 min-h-36" maxLength={20000} value={form.messages[channel].content} onChange={(event) => updateMessage(channel, { content: event.target.value })} placeholder={channel === 'sms' ? 'Write your SMS…' : channel === 'whatsapp' ? 'Write your WhatsApp message…' : 'Write your email…'} /></label>
              <div className="mt-2 flex justify-between text-xs text-[var(--text-secondary)]"><span>{form.messages[channel].content.length} characters</span>{channel === 'sms' && form.messages.sms.content.length > 160 && <span className="text-[var(--status-warning)]">Long SMS messages may be split by the provider.</span>}</div>
              <label className="mt-4 block text-xs font-semibold text-[var(--text-secondary)]">Additional instructions for this channel
                <input className="field mt-1.5 bg-white text-sm font-normal" maxLength={500} value={form.messages[channel].aiInstructions} onChange={(event) => updateMessage(channel, { aiInstructions: event.target.value })} placeholder="For example: make it friendlier, shorter, or add a clearer call to action" />
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="secondary-button text-xs" disabled={Boolean(aiBusy) || !form.compositionBrief.trim() || !form.messages[channel].content.trim()} onClick={() => void composeWithAi('enhance', channel)}>{aiBusy === 'enhance:' + channel ? 'Preparing suggestion…' : 'Enhance with AI'}</button>
                <button type="button" className="secondary-button text-xs" disabled={Boolean(aiBusy) || !form.compositionBrief.trim()} onClick={() => void composeWithAi('regenerate', channel)}>{aiBusy === 'regenerate:' + channel ? 'Regenerating…' : 'Regenerate this channel'}</button>
              </div>
              {aiProposals[channel] && <div className="mt-4 rounded-xl border border-[var(--brand-teal)] bg-[var(--brand-teal-soft)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold text-[var(--brand-navy)]">Suggested improvement — your current message is unchanged</p><div className="flex gap-2"><button type="button" className="primary-button px-3 py-2 text-xs" onClick={() => acceptAiProposal(channel)}>Accept suggestion</button><button type="button" className="secondary-button px-3 py-2 text-xs" onClick={() => setAiProposals((current) => ({ ...current, [channel]: undefined }))}>Reject</button></div></div>
                {channel === 'email' && <p className="mt-3 text-sm"><strong>Subject:</strong> {aiProposals.email?.subject}</p>}
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{aiProposals[channel]?.content}</p>
              </div>}
            </section>)}
          </div>}
        </div>}
        {step === 3 && <div className="space-y-5"><div><h3 className="text-lg font-semibold text-[var(--brand-navy)]">Select recipients</h3><p className="mt-1 text-sm text-[var(--text-secondary)]">Choose contacts, saved lists, or rules. Eligibility always requires both consent and valid destination information.</p></div>
          <div className="grid gap-3 md:grid-cols-3">{([{id:'manual',label:'Select contacts',detail:'Choose individual active contacts.'},{id:'lists',label:'Contact lists',detail:'Include contacts from saved lists.'},{id:'rules',label:'Build rules',detail:'Filter by existing contact fields.'}] as const).map((item) => <button type="button" key={item.id} aria-pressed={form.audience.mode === item.id} onClick={() => updateAudience({ mode: item.id, ...(item.id === 'manual' ? { listIds: [], rules: [] } : item.id === 'lists' ? { contactIds: [], rules: [] } : { contactIds: [], listIds: [] }) })} className={`rounded-xl border p-4 text-left ${form.audience.mode === item.id ? 'border-[var(--brand-teal)] bg-[var(--brand-teal-soft)]' : 'border-[var(--border)]'}`}><strong className="block text-sm text-[var(--brand-navy)]">{item.label}</strong><span className="mt-1 block text-xs text-[var(--text-secondary)]">{item.detail}</span></button>)}</div>
          {form.audience.mode === 'manual' && <section className="rounded-xl border border-[var(--border)] p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h4 className="font-semibold text-[var(--text-primary)]">Choose contacts</h4><p className="mt-1 text-xs text-[var(--text-secondary)]">{form.audience.contactIds.length} selected</p></div><button type="button" className="secondary-button text-xs" disabled={!contacts?.data.length} onClick={toggleVisibleContacts}>{allCurrentContactsSelected ? 'Deselect visible results' : 'Select visible results'}</button></div><label className="mt-3 block"><span className="sr-only">Search active contacts</span><input className="field" value={contactSearchInput} onChange={(event) => setContactSearchInput(event.target.value)} placeholder="Search name, phone or email" /></label><div className="mt-3 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">{contacts?.data.map((contact) => <label key={contact.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm"><input type="checkbox" checked={form.audience.contactIds.includes(contact.id)} onChange={() => updateAudience({ contactIds: form.audience.contactIds.includes(contact.id) ? form.audience.contactIds.filter((id) => id !== contact.id) : [...form.audience.contactIds, contact.id] })} /><span className="min-w-0 flex-1"><strong className="block truncate">{displayName(contact)}</strong><span className="text-xs text-[var(--text-secondary)]">{contact.phone || contact.email || 'No destination'}</span></span><span className="text-[10px] text-[var(--text-secondary)]">{contact.consents?.sms === 'opted_in' ? 'SMS consent' : ''}</span></label>)}{contacts?.data.length === 0 && <p className="p-4 text-sm text-[var(--text-secondary)]">No active contacts match this search.</p>}{!contacts && <p className="p-4 text-sm text-[var(--text-secondary)]">Search to load active contacts.</p>}</div>{contacts && contacts.pagination.pageCount > 1 && <div className="mt-3 flex justify-between text-xs"><span>Page {contactPage} of {contacts.pagination.pageCount}</span><div className="flex gap-2"><button type="button" className="secondary-button px-3 py-2 text-xs" disabled={contactPage <= 1} onClick={() => setContactPage((value) => value - 1)}>Previous</button><button type="button" className="secondary-button px-3 py-2 text-xs" disabled={contactPage >= contacts.pagination.pageCount} onClick={() => setContactPage((value) => value + 1)}>Next</button></div></div>}</section>}
          {form.audience.mode === 'lists' && <section className="rounded-xl border border-[var(--border)] p-4"><h4 className="font-semibold text-[var(--text-primary)]">Choose contact lists</h4><p className="mt-1 text-xs text-[var(--text-secondary)]">Contacts shared by selected lists are counted once.</p><div className="mt-3 space-y-2">{lists.map((list) => <label key={list.id} className="flex items-center gap-3 rounded-lg bg-[var(--surface-page)] px-3 py-2.5 text-sm"><input type="checkbox" checked={form.audience.listIds.includes(list.id)} onChange={() => updateAudience({ listIds: form.audience.listIds.includes(list.id) ? form.audience.listIds.filter((id) => id !== list.id) : [...form.audience.listIds, list.id] })} /><span className="flex-1 font-medium">{list.name}</span><span className="text-xs text-[var(--text-secondary)]">{list.memberCount ?? 0} members</span></label>)}{lists.length === 0 && <p className="text-sm text-[var(--text-secondary)]">No saved contact lists are available.</p>}</div></section>}
          {form.audience.mode === 'rules' && <section className="rounded-xl border border-[var(--border)] p-4"><div className="flex items-center justify-between gap-3"><div><h4 className="font-semibold text-[var(--text-primary)]">Contact field rules</h4><p className="mt-1 text-xs text-[var(--text-secondary)]">All rules must match. Fields come from your contacts and custom fields.</p></div><button type="button" className="text-xs font-semibold text-[var(--brand-teal)]" disabled={form.audience.rules.length >= 20} onClick={() => updateAudience({ rules: [...form.audience.rules, { field: fields.standardFields[0]?.field ?? 'firstName', operator: 'exists', value: '' }] })}>Add rule</button></div><div className="mt-4 space-y-2">{form.audience.rules.map((rule, index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]"><select className="field" aria-label="Audience rule field" value={rule.field} onChange={(event) => updateAudience({ rules: form.audience.rules.map((item, i) => i === index ? { ...item, field: event.target.value } : item) })}><optgroup label="Contact fields">{fields.standardFields.map((field) => <option key={field.field} value={field.field}>{field.label}</option>)}</optgroup>{fields.customFields.length > 0 && <optgroup label="Custom fields">{fields.customFields.map((field) => <option key={field} value={`customFields.${field}`}>{field}</option>)}</optgroup>}</select><select className="field" aria-label="Audience rule operator" value={rule.operator} onChange={(event) => updateAudience({ rules: form.audience.rules.map((item, i) => i === index ? { ...item, operator: event.target.value as Rule['operator'] } : item) })}><option value="exists">Has a value</option><option value="missing">Is empty</option><option value="equals">Equals</option><option value="contains">Contains</option></select>{rule.operator === 'equals' || rule.operator === 'contains' ? <input className="field" aria-label="Audience rule value" value={rule.value} onChange={(event) => updateAudience({ rules: form.audience.rules.map((item, i) => i === index ? { ...item, value: event.target.value } : item) })} placeholder="Value" /> : <span className="hidden sm:block" />}<button type="button" className="secondary-button px-3" aria-label="Remove audience rule" onClick={() => updateAudience({ rules: form.audience.rules.filter((_, i) => i !== index) })}>×</button></div>)}{form.audience.rules.length === 0 && <p className="rounded-lg bg-[var(--surface-page)] p-4 text-sm text-[var(--text-secondary)]">Add at least one rule to select matching active contacts.</p>}</div></section>}
          <section className="rounded-xl border border-[var(--border)] p-4"><h4 className="font-semibold text-[var(--text-primary)]">Channel allocation</h4><div className="mt-3 grid gap-2 md:grid-cols-3">{([{id:'even',label:'Even distribution',detail:'Allocate each eligible contact to one channel, balanced across channels.'},{id:'all_channels',label:'All selected channels',detail:'Assign each contact to every selected channel where they are eligible.'},{id:'manual',label:'Choose per contact',detail:'Set one eligible channel for each contact in the preview.'}] as const).map((item) => <label key={item.id} className="flex cursor-pointer items-start gap-2 rounded-lg bg-[var(--surface-page)] p-3 text-sm"><input type="radio" name="distribution" checked={form.audience.distribution === item.id} onChange={() => updateAudience({ distribution: item.id, assignments: {} })} className="mt-1" /><span><strong className="block">{item.label}</strong><span className="mt-1 block text-xs leading-5 text-[var(--text-secondary)]">{item.detail}</span></span></label>)}</div></section>
          <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-[var(--text-secondary)]">Eligibility requires explicit channel consent and valid contact information.</p><button className="secondary-button" disabled={previewBusy || !form.channels.length} onClick={() => void refreshAudiencePreview()}>{previewBusy ? 'Checking…' : 'Preview eligibility'}</button></div>
          {summary && <section className="rounded-xl border border-[var(--border)] p-4"><div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat label="Selected contacts" value={summary.selectedContacts} /><Stat label="Missing contact info" value={summary.contactsMissingContactInformation} /><Stat label="No required consent" value={summary.contactsWithoutRequiredConsent} /><Stat label="Unassigned" value={summary.unassignedContacts} /></div><div className="mt-3 flex flex-wrap gap-2">{form.channels.map((channel) => <span key={channel} className="rounded-full bg-[var(--brand-teal-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--brand-teal)]">{channel.toUpperCase()}: {summary.eligiblePerChannel[channel] ?? 0} eligible</span>)}<span className="rounded-full bg-[var(--surface-muted)] px-3 py-1.5 text-xs font-semibold">{summary.plannedChannelAssignments} planned assignments</span></div><div className="mt-4 max-h-80 overflow-auto rounded-lg border border-[var(--border)]">{displayedRecipients.map((recipient) => <div key={recipient.contactId} className="flex flex-wrap items-start gap-3 border-b border-[var(--border)] p-3 text-sm last:border-0"><div className="min-w-[160px] flex-1"><strong>{displayName(recipient)}</strong><p className="text-xs text-[var(--text-secondary)]">{recipient.phone || recipient.email || 'No destination'}</p>{Object.entries(recipient.channelReasons).map(([channel, reasons]) => reasons.map((reason) => <p key={`${channel}-${reason}`} className="mt-1 text-[11px] text-[var(--status-warning)]">{channel.toUpperCase()}: {reason}</p>))}</div><p className="text-xs text-[var(--text-secondary)]">Eligible: {recipient.eligibleChannels.length ? recipient.eligibleChannels.map((channel) => channel.toUpperCase()).join(', ') : 'None'}</p>{form.audience.distribution === 'manual' && <select aria-label={`Assigned channel for ${displayName(recipient)}`} className="field w-auto min-w-36 py-2 text-xs" value={form.audience.assignments[recipient.contactId] ?? ''} onChange={(event) => updateAudience({ assignments: { ...form.audience.assignments, [recipient.contactId]: event.target.value ? event.target.value as Channel : null } })}><option value="">Unassigned</option>{recipient.eligibleChannels.map((channel) => <option key={channel} value={channel}>{channel.toUpperCase()}</option>)}</select>}<p className="w-full text-xs font-semibold text-[var(--brand-teal)]">Assigned: {recipient.assignedChannels.length ? recipient.assignedChannels.map((channel) => channel.toUpperCase()).join(', ') : 'None'}</p></div>)}{form.recipients.length === 0 && <p className="p-5 text-sm text-[var(--text-secondary)]">No contacts match the current audience selection.</p>}</div>{audiencePages > 1 && <div className="mt-2 flex items-center justify-between text-xs"><span>Recipient page {recipientPage} of {audiencePages}</span><div className="flex gap-2"><button className="secondary-button px-3 py-2 text-xs" disabled={recipientPage <= 1} onClick={() => setRecipientPage((value) => value - 1)}>Previous</button><button className="secondary-button px-3 py-2 text-xs" disabled={recipientPage >= audiencePages} onClick={() => setRecipientPage((value) => value + 1)}>Next</button></div></div>}</section>}
        </div>}
        {step === 4 && <div className="mx-auto max-w-4xl space-y-5"><div><h3 className="text-lg font-semibold text-[var(--brand-navy)]">Review campaign draft</h3><p className="mt-1 text-sm text-[var(--text-secondary)]">Review saved details, current recipient eligibility and SMS dispatch authorization.</p></div>{messageWarnings.length > 0 && <p className="rounded-xl border border-[#fedf89] bg-[#fffaeb] p-4 text-sm text-[var(--status-warning)]">Add message content for: {messageWarnings.map((channel) => channel.toUpperCase()).join(', ')}.</p>}{form.channels.length === 0 && <p className="rounded-xl border border-[#fedf89] bg-[#fffaeb] p-4 text-sm text-[var(--status-warning)]">No channels have been selected.</p>}{!summary && <p className="rounded-xl border border-[#fedf89] bg-[#fffaeb] p-4 text-sm text-[var(--status-warning)]">Audience eligibility has not been evaluated yet. Return to Recipients and preview the audience.</p>}
          <section className="rounded-2xl border border-[var(--border)] p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand-teal)]">Draft details</p><h4 className="mt-1 text-xl font-semibold text-[var(--brand-navy)]">{form.name || 'Untitled campaign'}</h4><p className="mt-1 text-sm text-[var(--text-secondary)]">{form.description || 'No description'}</p></div><span className="rounded-full bg-[var(--brand-teal-soft)] px-3 py-1 text-xs font-semibold text-[var(--brand-teal)]">Draft</span></div><p className="mt-3 text-sm text-[var(--text-body)]">Channels: {form.channels.length ? form.channels.map((channel) => channel.toUpperCase()).join(', ') : 'None selected'}</p></section>
          <section className="rounded-2xl border border-[var(--border)] p-5"><p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand-teal)]">Sender accountability</p><h4 className="mt-1 text-lg font-semibold text-[var(--brand-navy)]">Campaign and contact source</h4><p className="mt-1 text-sm text-[var(--text-secondary)]">These statements are recorded with your campaign review. An existing customer relationship does not by itself grant marketing consent.</p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold sm:col-span-2">Campaign purpose<textarea className="field mt-1.5 min-h-20" maxLength={1000} value={form.accountability.purpose} onChange={(event) => setForm((current) => ({ ...current, accountability: { ...current.accountability, purpose: event.target.value } }))} placeholder="What is this campaign intended to communicate?" /></label>
              <label className="block text-sm font-semibold">Intended recipient relationship<select className="field mt-1.5" value={form.accountability.recipientRelationship} onChange={(event) => setForm((current) => ({ ...current, accountability: { ...current.accountability, recipientRelationship: event.target.value } }))}><option value="">Choose relationship</option><option value="customers">Customers</option><option value="subscribers">Subscribers</option><option value="event_attendees">Event attendees</option><option value="leads">Leads</option><option value="members">Members</option><option value="other">Other</option></select></label>
              <label className="block text-sm font-semibold">Contact source<select className="field mt-1.5" value={form.accountability.contactSource} onChange={(event) => setForm((current) => ({ ...current, accountability: { ...current.accountability, contactSource: event.target.value } }))}><option value="">Choose source</option><option value="website_registration">Website registration</option><option value="online_signup_form">Online sign-up form</option><option value="paper_registration">Paper registration</option><option value="in_person_registration">In-person registration</option><option value="existing_customer_records">Existing customer records</option><option value="imported_consent_records">Imported consent records</option><option value="other">Other</option></select></label>
              <label className="block text-sm font-semibold">Lawful basis category<select className="field mt-1.5" value={form.accountability.lawfulBasisType} onChange={(event) => setForm((current) => ({ ...current, accountability: { ...current.accountability, lawfulBasisType: event.target.value } }))}><option value="">Choose basis</option><option value="consent">Consent</option><option value="contract">Contract</option><option value="legal_obligation">Legal obligation</option><option value="legitimate_interests">Legitimate interests</option><option value="other">Other</option></select></label>
              <label className="block text-sm font-semibold">How was permission or another basis obtained?<textarea className="field mt-1.5 min-h-20" maxLength={2000} value={form.accountability.lawfulBasisExplanation} onChange={(event) => setForm((current) => ({ ...current, accountability: { ...current.accountability, lawfulBasisExplanation: event.target.value } }))} placeholder="Describe the process and how it applies to these selected contacts." /></label>
              <label className="block text-sm font-semibold">Are supporting records retained?<select className="field mt-1.5" value={form.accountability.evidenceRetained === null ? '' : String(form.accountability.evidenceRetained)} onChange={(event) => setForm((current) => ({ ...current, accountability: { ...current.accountability, evidenceRetained: event.target.value === '' ? null : event.target.value === 'true' } }))}><option value="">Choose one</option><option value="true">Yes</option><option value="false">No / not available</option></select></label>
              <label className="block text-sm font-semibold sm:col-span-2">Evidence reference or description (optional)<input className="field mt-1.5" maxLength={2000} value={form.accountability.evidenceReference} onChange={(event) => setForm((current) => ({ ...current, accountability: { ...current.accountability, evidenceReference: event.target.value } }))} placeholder="Internal record name or reference; do not enter identity documents" /></label>
              <label className="flex items-start gap-2 text-sm sm:col-span-2"><input className="mt-1" type="checkbox" checked={form.accountability.unusualBasis} onChange={(event) => setForm((current) => ({ ...current, accountability: { ...current.accountability, unusualBasis: event.target.checked } }))} /><span>My contact source or lawful basis is unusual and needs explanation.</span></label>
              {(form.accountability.contactSource === 'other' || form.accountability.lawfulBasisType === 'other' || form.accountability.unusualBasis) && <label className="block text-sm font-semibold sm:col-span-2">Explain the unusual source or basis<textarea className="field mt-1.5 min-h-20" maxLength={2000} value={form.accountability.unusualSourceExplanation} onChange={(event) => setForm((current) => ({ ...current, accountability: { ...current.accountability, unusualSourceExplanation: event.target.value } }))} /></label>}
            </div>
            <div className="mt-5 rounded-xl bg-[var(--surface-page)] p-4"><h5 className="text-sm font-semibold">Sender declaration</h5><p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">To record this campaign version for review, confirm all statements. This is an accountability record, not proof of consent and not a transfer of Tuma’s legal responsibilities.</p><div className="mt-3 space-y-2 text-sm">{([['lawfulBasisConfirmed', 'I have a lawful basis for using the selected contacts for this campaign.'], ['supportingRecordsConfirmed', 'I have retained supporting records where applicable.'], ['withdrawalsRespectedConfirmed', 'I will respect withdrawals and opt-outs.'], ['informationAccurateConfirmed', 'The information I supplied for this campaign is accurate.']] as const).map(([key, label]) => <label key={key} className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={form.confirmations[key]} onChange={(event) => setForm((current) => ({ ...current, confirmations: { ...current.confirmations, [key]: event.target.checked } }))} /><span>{label}</span></label>)}</div></div>
          </section>
          {form.channels.map((channel) => <section key={channel} className="rounded-2xl border border-[var(--border)] p-5"><h4 className="font-semibold text-[var(--brand-navy)]">{channel.toUpperCase()} message</h4>{channel === 'email' && <p className="mt-2 text-sm"><strong>Subject:</strong> {form.messages.email.subject || <span className="text-[var(--status-warning)]">No subject</span>}</p>}<p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[var(--text-body)]">{form.messages[channel].content || <span className="text-[var(--status-warning)]">No message content</span>}</p></section>)}
          {summary && <section className="rounded-2xl border border-[var(--border)] p-5"><h4 className="font-semibold text-[var(--brand-navy)]">Audience and eligibility</h4><div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat label="Selected" value={summary.selectedContacts} /><Stat label="Missing contact info" value={summary.contactsMissingContactInformation} /><Stat label="Without consent" value={summary.contactsWithoutRequiredConsent} /><Stat label="Unassigned" value={summary.unassignedContacts} /></div><div className="mt-3 space-y-2">{form.channels.map((channel) => <p key={channel} className="text-sm"><strong>{channel.toUpperCase()}:</strong> {summary.eligiblePerChannel[channel] ?? 0} eligible contacts · {form.recipients.filter((recipient) => recipient.assignedChannels.includes(channel)).length} assigned</p>)}</div><p className="mt-2 text-sm font-semibold">Total planned channel assignments: {summary.plannedChannelAssignments}</p><p className="mt-3 text-xs leading-5 text-[var(--text-secondary)]">Contacts without channel-specific opt-in or a valid destination are excluded from assignments. No consent records are changed by campaign planning.</p></section>}
          {form.channels.includes('sms') && <section className="rounded-2xl border border-[var(--border)] p-5" aria-label="SMS delivery review"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand-teal)]">SMS dispatch</p><h4 className="mt-1 text-lg font-semibold text-[var(--brand-navy)]">Delivery eligibility and progress</h4><p className="mt-1 text-sm text-[var(--text-secondary)]">Eligibility is rechecked on the server at queue time. A queued message is not proof of provider acceptance or delivery.</p></div><button className="primary-button" disabled={dispatchBusy || !form.id || !smsPreview?.estimatedMessageCount || !smsPreview.messageValid || !smsPreview.channelEnabled || !riskAssessment?.isCurrent || riskAssessment.recommendedAction !== 'allow' || riskAssessment.isHeld} onClick={() => void dispatchSms()}>{dispatchBusy ? 'Queueing…' : `Confirm and queue ${smsPreview?.estimatedMessageCount ?? 0} SMS`}</button></div>
            {!smsPreview ? <p className="mt-4 rounded-xl bg-[var(--surface-page)] p-3 text-sm text-[var(--text-secondary)]">Loading current SMS eligibility…</p> : <><div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat label="Eligible now" value={smsPreview.estimatedMessageCount} /><Stat label="Excluded" value={smsPreview.excluded.length} /><Stat label="Message characters" value={form.messages.sms.content.trim().length} /><Stat label="Queued or processed" value={smsProgress?.deliveries.length ?? 0} /></div>{!smsPreview.messageValid && <p className="mt-3 text-sm text-[var(--status-error)]">SMS text is required and must be 1,600 characters or fewer.</p>}<div className="mt-4"><h5 className="text-sm font-semibold">Eligible SMS recipients (destination masked)</h5>{smsPreview.eligible.length ? <ul className="mt-2 max-h-36 space-y-1 overflow-auto">{smsPreview.eligible.slice(0, 100).map((row) => <li key={row.contactId} className="rounded-lg bg-[var(--surface-page)] px-3 py-2 text-xs"><strong>{row.name}</strong><span className="ml-2 text-[var(--text-secondary)]">{row.destination ?? 'No destination'}</span></li>)}</ul> : <p className="mt-2 text-sm text-[var(--text-secondary)]">No currently assigned SMS recipients are eligible.</p>}</div><div className="mt-4"><h5 className="text-sm font-semibold">Excluded recipients and reasons</h5>{smsPreview.excluded.length ? <ul className="mt-2 max-h-44 space-y-2 overflow-auto">{smsPreview.excluded.slice(0, 100).map((row) => <li key={row.contactId} className="rounded-lg bg-[var(--surface-page)] p-3 text-xs"><span className="font-medium">{row.name}</span><span className="text-[var(--text-secondary)]"> · {row.destination ?? 'No destination'} · {row.reasons.join('; ')}</span></li>)}</ul> : <p className="mt-2 text-sm text-[var(--text-secondary)]">No currently assigned SMS recipients are excluded.</p>}</div><div className="mt-4"><div className="flex items-center justify-between"><h5 className="text-sm font-semibold">Delivery status</h5><button type="button" className="secondary-button px-3 py-1.5 text-xs" disabled={progressBusy} onClick={() => void refreshSmsProgress()}>{progressBusy ? 'Refreshing…' : 'Refresh progress'}</button></div>{smsProgress?.deliveries.length ? <div className="mt-2 flex flex-wrap gap-2">{Object.entries(smsProgress.counts).map(([status, count]) => <span key={status} className="rounded-full bg-[var(--surface-muted)] px-3 py-1 text-xs font-semibold">{status}: {count}</span>)}</div> : <p className="mt-2 text-sm text-[var(--text-secondary)]">No SMS delivery jobs have been queued.</p>}</div></>}
          </section>}
          {form.channels.includes('whatsapp') && <section className="rounded-2xl border border-[var(--border)] p-5" aria-label="WhatsApp delivery review"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand-teal)]">WhatsApp dispatch</p><h4 className="mt-1 text-lg font-semibold text-[var(--brand-navy)]">Delivery eligibility and progress</h4><p className="mt-1 text-sm text-[var(--text-secondary)]">WhatsApp consent is checked separately from SMS consent.</p></div><button className="primary-button" disabled={dispatchBusy || !form.id || !whatsappPreview?.estimatedMessageCount || !whatsappPreview.messageValid || !whatsappPreview.channelEnabled || !riskAssessment?.isCurrent || riskAssessment.recommendedAction !== 'allow' || riskAssessment.isHeld} onClick={() => void dispatchWhatsApp()}>{dispatchBusy ? 'Queueing…' : `Confirm and queue ${whatsappPreview?.estimatedMessageCount ?? 0} WhatsApp`}</button></div>{!whatsappPreview ? <p className="mt-4 text-sm text-[var(--text-secondary)]">Loading current WhatsApp eligibility…</p> : <><div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3"><Stat label="Eligible" value={whatsappPreview.estimatedMessageCount} /><Stat label="Excluded" value={whatsappPreview.excluded.length} /><Stat label="Queued or processed" value={whatsappProgress?.deliveries.length ?? 0} /></div><div className="mt-3 max-h-40 space-y-1 overflow-auto text-xs">{whatsappPreview.eligible.slice(0, 100).map((row) => <p key={row.contactId} className="rounded bg-[var(--surface-page)] p-2"><strong>{row.name}</strong> · {row.destination}</p>)}{whatsappPreview.excluded.slice(0, 100).map((row) => <p key={row.contactId} className="rounded bg-[var(--surface-page)] p-2"><strong>{row.name}</strong> · {row.destination ?? 'No destination'} · {row.reasons.join('; ')}</p>)}</div><div className="mt-3 flex flex-wrap gap-2">{Object.entries(whatsappProgress?.counts ?? {}).map(([status, count]) => <span key={status} className="rounded-full bg-[var(--surface-muted)] px-3 py-1 text-xs">{status}: {count}</span>)}</div></>}</section>}
          {form.channels.includes('email') && <section className="rounded-2xl border border-[var(--border)] p-5" aria-label="Email delivery review"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand-teal)]">Email dispatch</p><h4 className="mt-1 text-lg font-semibold text-[var(--brand-navy)]">Delivery eligibility and progress</h4><p className="mt-1 text-sm text-[var(--text-secondary)]">Brevo is primary. SMTP2GO is used only when Brevo explicitly rejects for quota exhaustion.</p></div><button className="primary-button" disabled={dispatchBusy || !form.id || !emailPreview?.estimatedMessageCount || !emailPreview.messageValid || !emailPreview.channelEnabled || !riskAssessment?.isCurrent || riskAssessment.recommendedAction !== 'allow' || riskAssessment.isHeld} onClick={() => void dispatchEmail()}>{dispatchBusy ? 'Queueing…' : `Confirm and queue ${emailPreview?.estimatedMessageCount ?? 0} email`}</button></div>{!emailPreview ? <p className="mt-4 text-sm text-[var(--text-secondary)]">Loading email eligibility…</p> : <><div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat label="Eligible" value={emailPreview.estimatedMessageCount} /><Stat label="Excluded" value={emailPreview.excluded.length} /><Stat label="Queued or processed" value={emailProgress?.deliveries.length ?? 0} /><Stat label="Email characters" value={form.messages.email.content.length} /></div><div className="mt-3 max-h-40 space-y-1 overflow-auto text-xs">{emailPreview.eligible.slice(0,100).map(row=><p key={row.contactId} className="rounded bg-[var(--surface-page)] p-2"><strong>{row.name}</strong> · {row.destination}</p>)}{emailPreview.excluded.slice(0,100).map(row=><p key={row.contactId} className="rounded bg-[var(--surface-page)] p-2"><strong>{row.name}</strong> · {row.destination ?? 'No email'} · {row.reasons.join('; ')}</p>)}</div><div className="mt-3 flex flex-wrap gap-2">{emailProgressCounts(emailProgress).map(([status,count])=><span key={status} className="rounded-full bg-[var(--surface-muted)] px-3 py-1 text-xs">{status}: {count}</span>)}</div><div className="mt-2 space-y-1 text-xs">{emailProgress?.deliveries.slice(0,10).map(row=><p key={row.id}>{row.provider}: {row.status}</p>)}</div></>}</section>}
          {riskAssessment && <TrustSafetyReview assessment={riskAssessment} />}
        </div>}
      </main>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-white px-5 py-4 sm:px-7"><button className="text-sm font-semibold text-[var(--text-secondary)]" disabled={saving} onClick={() => setEditorOpen(false)}>Close</button><div className="flex flex-wrap gap-2"><button className="secondary-button" disabled={saving || assessmentBusy} onClick={() => void saveDraft()}>{saving ? 'Saving…' : 'Save draft'}</button>{step > 0 && <button className="secondary-button" disabled={saving || assessmentBusy} onClick={() => setStep((value) => value - 1)}>Back</button>}{step < 4 && <button className="primary-button" disabled={saving || previewBusy || assessmentBusy} onClick={() => void continueTo(step + 1)}>{saving ? 'Saving…' : step === 3 ? 'Save audience and review' : 'Save and continue'} <Icon name="arrow" size={16} /></button>}{step === 4 && <button className="primary-button" disabled={saving || assessmentBusy || !declarationConfirmed} onClick={() => void confirmAccountabilityAndAssess()}>{assessmentBusy ? 'Recording and assessing…' : 'Confirm declarations and assess'} <Icon name="arrow" size={16} /></button>}</div></footer>
    </CampaignDialog>}
  </div>;
}
