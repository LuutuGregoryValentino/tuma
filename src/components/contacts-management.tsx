'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { ImportWizard, type ContactList } from '@/components/contacts-workspace';

type Page<T> = { data: T[]; pagination: { page: number; limit: number; total: number; pageCount: number } };
type Consent = { channel: 'sms' | 'whatsapp' | 'email'; state: 'unknown' | 'opted_in' | 'opted_out'; source?: string | null; updatedAt?: string | null };
type Contact = {
  id: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null;
  customFields: Record<string, unknown>; createdAt: string; updatedAt: string; archivedAt: string | null;
  lists: ContactList[]; consents: Record<string, Consent['state']>;
};
type ContactDetails = { contact: Contact; lists: ContactList[]; consents: Consent[]; consentHistory: Array<{ id: string; channel: string; eventType: string; source: string; evidence: Record<string, unknown>; occurredAt: string }> };
type ContactStats = { total: number; active: number; archived: number; withPhone: number; withEmail: number };
type ContactListRow = ContactList & { description: string | null; memberCount: number; activeMemberCount: number; createdAt: string; updatedAt: string };
type ListDetails = ContactListRow & { contacts: Array<{ id: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; archivedAt: string | null; addedAt: string }>; pagination: Page<unknown>['pagination'] };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
    throw new Error(Array.isArray(body?.message) ? body.message.join(' ') : body?.message || `Request failed (${response.status}).`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function date(value?: string | null) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? '—' : parsed.toLocaleString();
}

function name(contact: Pick<Contact, 'firstName' | 'lastName'>) {
  return [contact.firstName, contact.lastName].filter(Boolean).join(' ') || 'Unnamed contact';
}

function Pager({ page, pageCount, onPage }: { page: number; pageCount: number; onPage: (value: number) => void }) {
  return <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-3"><p className="text-xs text-[var(--text-secondary)]">Page {page} of {Math.max(pageCount, 1)}</p><div className="flex gap-2"><button className="secondary-button px-3 py-2 text-xs disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button><button className="secondary-button px-3 py-2 text-xs disabled:opacity-40" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>Next</button></div></div>;
}

function Modal({ title, children, onClose, wide = false }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return <div className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-[#101828]/55 p-3 sm:p-5"><section role="dialog" aria-modal="true" aria-label={title} className={`my-auto max-h-[94vh] w-full ${wide ? 'max-w-4xl' : 'max-w-xl'} overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-7`}><div className="mb-5 flex items-start justify-between gap-3"><h2 className="text-xl font-semibold text-[var(--brand-navy)]">{title}</h2><button type="button" onClick={onClose} className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]" aria-label="Close"><Icon name="close" /></button></div>{children}</section></div>;
}

function ConsentBadge({ state }: { state?: Consent['state'] }) {
  const value = state ?? 'unknown';
  const style = value === 'opted_in' ? 'bg-[#eaf6ed] text-[var(--status-success)]' : value === 'opted_out' ? 'bg-[#fef0ef] text-[var(--status-error)]' : 'bg-[var(--surface-muted)] text-[var(--text-secondary)]';
  return <span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-semibold ${style}`}>{value === 'opted_in' ? 'Opted in' : value === 'opted_out' ? 'Opted out' : 'Unknown'}</span>;
}

function ContactForm({ contact, lists, onSave, onCancel }: { contact?: Contact; lists: ContactListRow[]; onSave: (body: Record<string, unknown>) => Promise<void>; onCancel: () => void }) {
  const [firstName, setFirstName] = useState(contact?.firstName ?? '');
  const [lastName, setLastName] = useState(contact?.lastName ?? '');
  const [phone, setPhone] = useState(contact?.phone ?? '');
  const [email, setEmail] = useState(contact?.email ?? '');
  const [listId, setListId] = useState('');
  const [fields, setFields] = useState<Array<{ key: string; value: string }>>(() => Object.entries(contact?.customFields ?? {}).map(([key, value]) => ({ key, value: String(value ?? '') })));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (firstName.length > 100) errors.firstName = 'Use 100 characters or fewer.';
    if (lastName.length > 100) errors.lastName = 'Use 100 characters or fewer.';
    if (phone.trim().length > 64) errors.phone = 'Use 64 characters or fewer.';
    if (email.trim().length > 254 || (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))) errors.email = 'Enter a valid email address.';
    if (!phone.trim() && !email.trim()) errors.phone = 'Add a phone number or email address.';
    if (fields.some(({ key }) => !key.trim())) errors.customFields = 'Every custom field needs a name.';
    const keys = fields.map(({ key }) => key.trim().toLowerCase()).filter(Boolean);
    if (new Set(keys).size !== keys.length) errors.customFields = 'Custom field names must be unique.';
    setFieldErrors(errors);
    setError('');
    if (Object.keys(errors).length) return;
    setSaving(true);
    const customFields = Object.fromEntries(fields.filter(({ key }) => key.trim()).map(({ key, value }) => [key.trim(), value]));
    try {
      await onSave({ firstName: firstName.trim() || null, lastName: lastName.trim() || null, phone: phone.trim() || null, email: email.trim() || null, customFields, ...(!contact && listId ? { listId } : {}) });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save this contact.'); }
    finally { setSaving(false); }
  }

  return <form className="space-y-4" onSubmit={submit} noValidate>
    {error && <p role="alert" className="rounded-lg bg-[#fef3f2] p-3 text-sm text-[var(--status-error)]">{error}</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-semibold text-[var(--text-body)]">First name<input className="field mt-1.5" maxLength={100} value={firstName} onChange={(event) => setFirstName(event.target.value)} aria-invalid={!!fieldErrors.firstName} />{fieldErrors.firstName && <span className="mt-1 block text-xs text-[var(--status-error)]">{fieldErrors.firstName}</span>}</label>
      <label className="text-sm font-semibold text-[var(--text-body)]">Last name<input className="field mt-1.5" maxLength={100} value={lastName} onChange={(event) => setLastName(event.target.value)} aria-invalid={!!fieldErrors.lastName} />{fieldErrors.lastName && <span className="mt-1 block text-xs text-[var(--status-error)]">{fieldErrors.lastName}</span>}</label>
      <label className="text-sm font-semibold text-[var(--text-body)]">Phone<input className="field mt-1.5" type="tel" maxLength={64} value={phone} onChange={(event) => setPhone(event.target.value)} aria-invalid={!!fieldErrors.phone} />{fieldErrors.phone && <span className="mt-1 block text-xs text-[var(--status-error)]">{fieldErrors.phone}</span>}</label>
      <label className="text-sm font-semibold text-[var(--text-body)]">Email<input className="field mt-1.5" type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} aria-invalid={!!fieldErrors.email} />{fieldErrors.email && <span className="mt-1 block text-xs text-[var(--status-error)]">{fieldErrors.email}</span>}</label>
    </div>
    {!contact && <label className="block text-sm font-semibold text-[var(--text-body)]">Add to a list <select className="field mt-1.5" value={listId} onChange={(event) => setListId(event.target.value)}><option value="">No list</option>{lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}</select></label>}
    <div><div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold text-[var(--text-body)]">Custom fields</h3><button type="button" className="text-xs font-semibold text-[var(--brand-teal)]" onClick={() => setFields((current) => [...current, { key: '', value: '' }])}>Add field</button></div>
      {fieldErrors.customFields && <p className="mb-2 text-xs text-[var(--status-error)]">{fieldErrors.customFields}</p>}
      {fields.length === 0 ? <p className="rounded-lg bg-[var(--surface-page)] p-3 text-xs text-[var(--text-secondary)]">No custom fields added.</p> : <div className="space-y-2">{fields.map((field, index) => <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2"><input className="field" placeholder="Field name" aria-label="Custom field name" value={field.key} onChange={(event) => setFields((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, key: event.target.value } : item))} /><input className="field" placeholder="Value" aria-label="Custom field value" value={field.value} onChange={(event) => setFields((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item))} /><button type="button" className="secondary-button px-3" aria-label="Remove custom field" onClick={() => setFields((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button></div>)}</div>}
    </div>
    {!contact && <p className="rounded-lg bg-[var(--brand-teal-soft)] p-3 text-xs leading-5 text-[var(--text-body)]">A phone number or email address is required. Adding contact details does not record messaging consent.</p>}
    <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-4"><button type="button" className="secondary-button" onClick={onCancel}>Cancel</button><button className="primary-button" disabled={saving}>{saving ? 'Saving…' : contact ? 'Save changes' : 'Add contact'}</button></div>
  </form>;
}

function ContactDetailsPanel({ details, onClose, onChanged, onEdit }: { details: ContactDetails; onClose: () => void; onChanged: () => void; onEdit: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function changeConsent(channel: Consent['channel'], eventType: 'granted' | 'withdrawn') {
    const action = eventType === 'granted' ? 'record opt-in' : 'record opt-out';
    if (!window.confirm(`Confirm that you want to ${action} ${details.contact.email || details.contact.phone || name(details.contact)} for ${channel === 'sms' ? 'SMS' : channel}? This records a consent event.`)) return;
    setBusy(true); setError('');
    try {
      await api(`/api/internal/contacts/${details.contact.id}/consent-events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel, eventType, source: 'contacts_ui_manual', evidence: { confirmedInUi: true } }) });
      onChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update consent.'); }
    finally { setBusy(false); }
  }
  const contact = details.contact;
  return <Modal title={name(contact)} onClose={onClose} wide>
    {error && <p role="alert" className="mb-4 rounded-lg bg-[#fef3f2] p-3 text-sm text-[var(--status-error)]">{error}</p>}
    <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
      <div className="space-y-5"><section className="rounded-xl bg-[var(--surface-page)] p-4"><h3 className="font-semibold text-[var(--text-primary)]">Contact information</h3><dl className="mt-3 space-y-3 text-sm"><div><dt className="text-xs text-[var(--text-secondary)]">Phone</dt><dd className="mt-0.5 text-[var(--text-body)]">{contact.phone || '—'}</dd></div><div><dt className="text-xs text-[var(--text-secondary)]">Email</dt><dd className="mt-0.5 text-[var(--text-body)]">{contact.email || '—'}</dd></div>{Object.entries(contact.customFields ?? {}).map(([key, value]) => <div key={key}><dt className="text-xs text-[var(--text-secondary)]">{key}</dt><dd className="mt-0.5 text-[var(--text-body)]">{String(value ?? '—')}</dd></div>)}</dl><button type="button" onClick={onEdit} className="secondary-button mt-4">Edit details</button></section>
        <section><h3 className="font-semibold text-[var(--text-primary)]">Contact lists</h3>{details.lists.length ? <ul className="mt-2 flex flex-wrap gap-2">{details.lists.map((list) => <li key={list.id} className="rounded-full bg-[var(--brand-teal-soft)] px-3 py-1 text-xs font-semibold text-[var(--brand-teal)]">{list.name}</li>)}</ul> : <p className="mt-2 text-sm text-[var(--text-secondary)]">Not assigned to a list.</p>}</section>
        <p className="text-xs leading-5 text-[var(--text-secondary)]">Created {date(contact.createdAt)}<br />Last updated {date(contact.updatedAt)}{contact.archivedAt ? <><br />Archived {date(contact.archivedAt)}</> : null}</p>
      </div>
      <div className="space-y-5"><section><h3 className="font-semibold text-[var(--text-primary)]">Messaging consent</h3><p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">Contact information does not indicate permission to message. Only recorded consent events change these states.</p><div className="mt-3 space-y-2">{details.consents.map((consent) => <div key={consent.channel} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] p-3"><div><p className="text-sm font-semibold capitalize text-[var(--text-body)]">{consent.channel === 'sms' ? 'SMS' : consent.channel}</p><div className="mt-1"><ConsentBadge state={consent.state} /></div></div><div className="flex gap-2"><button type="button" className="secondary-button px-2.5 py-2 text-xs" disabled={busy || consent.state === 'opted_in'} onClick={() => changeConsent(consent.channel, 'granted')}>Record opt-in</button><button type="button" className="secondary-button px-2.5 py-2 text-xs" disabled={busy || consent.state === 'opted_out'} onClick={() => changeConsent(consent.channel, 'withdrawn')}>Record opt-out</button></div></div>)}</div></section>
        <section><h3 className="font-semibold text-[var(--text-primary)]">Consent history</h3>{details.consentHistory.length ? <ol className="mt-2 max-h-52 space-y-2 overflow-y-auto">{details.consentHistory.map((event) => <li key={event.id} className="rounded-lg bg-[var(--surface-page)] p-3 text-xs"><p className="font-semibold capitalize text-[var(--text-body)]">{event.channel}: {event.eventType}</p><p className="mt-1 text-[var(--text-secondary)]">Source: {event.source} · {date(event.occurredAt)}</p></li>)}</ol> : <p className="mt-2 text-sm text-[var(--text-secondary)]">No consent events have been recorded.</p>}</section>
      </div>
    </div>
  </Modal>;
}

function ContactListDialog({ listId, onClose, onChanged }: { listId: string; onClose: () => void; onChanged: () => void }) {
  const [details, setDetails] = useState<ListDetails | null>(null);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [candidates, setCandidates] = useState<Page<Contact> | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [memberRefresh, setMemberRefresh] = useState(0);
  const [candidateRefresh, setCandidateRefresh] = useState(0);
  useEffect(() => { const timer = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 250); return () => clearTimeout(timer); }, [searchInput]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const load = async () => {
      try {
        const query = new URLSearchParams({ page: String(page), limit: '25' });
        if (search) query.set('q', search);
        const result = await api<ListDetails>(`/api/internal/contacts/contact-lists/${listId}?${query}`, { signal: controller.signal });
        if (active) { setDetails(result); setError(''); }
      } catch (cause) { if (active && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load list members.'); }
      finally { if (active) setLoading(false); }
    };
    void load();
    return () => { active = false; controller.abort(); };
  }, [listId, memberRefresh, page, search]);
  useEffect(() => {
    if (!showAdd) return;
    const query = new URLSearchParams({ page: '1', limit: '25', status: 'active', excludeListId: listId });
    if (search) query.set('q', search);
    void api<Page<Contact>>(`/api/internal/contacts?${query}`).then(setCandidates).catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not search contacts.'));
  }, [candidateRefresh, listId, search, showAdd]);

  async function membership(contactId: string, add: boolean) {
    setBusyId(contactId); setError('');
    try {
      if (add) await api(`/api/internal/contacts/contact-lists/${listId}/contacts/${contactId}`, { method: 'POST' });
      else {
        if (!window.confirm('Remove this contact from the list? The contact record will remain.')) return;
        await api(`/api/internal/contacts/contact-lists/${listId}/contacts/${contactId}`, { method: 'DELETE' });
      }
      setMemberRefresh((value) => value + 1);
      if (add) setCandidateRefresh((value) => value + 1);
      onChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update list membership.'); }
    finally { setBusyId(''); }
  }

  return <Modal title={details?.name ?? 'Contact list members'} onClose={onClose} wide>
    {error && <p role="alert" className="mb-3 rounded-lg bg-[#fef3f2] p-3 text-sm text-[var(--status-error)]">{error}</p>}
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-[var(--text-secondary)]">{details?.memberCount ?? details?.pagination.total ?? 0} members · {details?.activeMemberCount ?? '—'} active</p><button className="primary-button" onClick={() => { setShowAdd((value) => !value); setSearch(''); setSearchInput(''); }}>{showAdd ? 'Hide contact search' : 'Add contacts'}</button></div>
    {showAdd && <section className="mb-5 rounded-xl border border-[var(--border)] p-4"><label className="block text-sm font-semibold">Find contacts to add<input className="field mt-2" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search name, phone or email" /></label><div className="mt-3 max-h-48 divide-y divide-[var(--border)] overflow-y-auto">{candidates?.data.map((contact) => <div key={contact.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{name(contact)} · {contact.phone || contact.email}</span><button className="secondary-button px-3 py-2 text-xs" disabled={busyId === contact.id} onClick={() => membership(contact.id, true)}>Add</button></div>)}{candidates && candidates.data.length === 0 && <p className="py-3 text-sm text-[var(--text-secondary)]">No available contacts match that search.</p>}</div></section>}
    <div className="overflow-x-auto rounded-xl border border-[var(--border)]"><table className="w-full min-w-[600px] text-left text-sm"><thead className="bg-[var(--surface-page)] text-xs text-[var(--text-secondary)]"><tr><th className="px-4 py-3">Contact</th><th className="px-4 py-3">Phone / email</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Added</th><th className="px-4 py-3">Action</th></tr></thead><tbody>{details?.contacts.map((contact) => <tr key={contact.id} className="border-t border-[var(--border)]"><td className="px-4 py-3 font-medium">{name(contact)}</td><td className="px-4 py-3">{contact.phone || contact.email || '—'}</td><td className="px-4 py-3">{contact.archivedAt ? 'Archived' : 'Active'}</td><td className="px-4 py-3">{date(contact.addedAt)}</td><td className="px-4 py-3"><button className="text-xs font-semibold text-[var(--status-error)]" disabled={busyId === contact.id} onClick={() => membership(contact.id, false)}>Remove</button></td></tr>)}</tbody></table>{loading && <p className="p-8 text-center text-sm text-[var(--text-secondary)]">Loading members…</p>}{!loading && details?.contacts.length === 0 && <p className="p-8 text-center text-sm text-[var(--text-secondary)]">This list has no matching members.</p>}{details && details.pagination.pageCount > 1 && <Pager page={details.pagination.page} pageCount={details.pagination.pageCount} onPage={setPage} />}</div>
  </Modal>;
}

function ListForm({ list, onSave, onCancel }: { list?: ContactListRow; onSave: (name: string) => Promise<void>; onCancel: () => void }) {
  const [value, setValue] = useState(list?.name ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value.trim() || value.trim().length > 100) { setError('Enter a list name of 1 to 100 characters.'); return; }
    setBusy(true); setError('');
    try { await onSave(value.trim()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save this list.'); }
    finally { setBusy(false); }
  }
  return <Modal title={list ? 'Rename contact list' : 'Create contact list'} onClose={onCancel}><form className="space-y-4" onSubmit={submit}><label className="block text-sm font-semibold">List name<input autoFocus className="field mt-2" maxLength={100} value={value} onChange={(event) => setValue(event.target.value)} /></label>{error && <p role="alert" className="text-sm text-[var(--status-error)]">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className="secondary-button" onClick={onCancel}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save list'}</button></div></form></Modal>;
}

export function ContactsManagement() {
  const [view, setView] = useState<'contacts' | 'lists'>('contacts');
  const [contacts, setContacts] = useState<Page<Contact> | null>(null);
  const [stats, setStats] = useState<ContactStats | null>(null);
  const [lists, setLists] = useState<Page<ContactListRow> | null>(null);
  const [page, setPage] = useState(1);
  const [listPage, setListPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'active' | 'archived' | 'all'>('active');
  const [method, setMethod] = useState('');
  const [listId, setListId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [contactDialog, setContactDialog] = useState<'add' | 'edit' | null>(null);
  const [activeContact, setActiveContact] = useState<Contact | null>(null);
  const [details, setDetails] = useState<ContactDetails | null>(null);
  const [listDialog, setListDialog] = useState<'create' | 'edit' | null>(null);
  const [activeList, setActiveList] = useState<ContactListRow | undefined>();
  const [membersListId, setMembersListId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => { const timer = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 250); return () => clearTimeout(timer); }, [searchInput]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const load = async () => {
      try {
        const contactQuery = new URLSearchParams({ page: String(page), limit: '25', status });
        const listQuery = new URLSearchParams({ page: String(listPage), limit: '100' });
        if (search) contactQuery.set('q', search);
        if (listId) contactQuery.set('listId', listId);
        if (method) contactQuery.set('method', method);
        const [contactsResult, statsResult, listsResult] = await Promise.all([
          api<Page<Contact>>(`/api/internal/contacts?${contactQuery}`, { signal: controller.signal }),
          api<ContactStats>('/api/internal/contacts/stats', { signal: controller.signal }),
          api<Page<ContactListRow>>(`/api/internal/contacts/contact-lists?${listQuery}`, { signal: controller.signal }),
        ]);
        if (!active) return;
        setContacts(contactsResult); setStats(statsResult); setLists(listsResult); setError('');
      } catch (cause) { if (active && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load contacts.'); }
      finally { if (active) setLoading(false); }
    };
    void load();
    return () => { active = false; controller.abort(); };
  }, [page, listPage, search, status, method, listId, refreshKey]);

  const listOptions = useMemo(() => lists?.data ?? [], [lists]);
  const refresh = () => setRefreshKey((key) => key + 1);
  const showSuccess = (message: string) => { setNotice(message); setError(''); setTimeout(() => setNotice(''), 4000); };

  async function saveContact(body: Record<string, unknown>) {
    if (contactDialog === 'edit' && activeContact) {
      await api(`/api/internal/contacts/${activeContact.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      setContactDialog(null); setActiveContact(null); refresh(); showSuccess('Contact details saved.');
    } else {
      await api('/api/internal/contacts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      setContactDialog(null); refresh(); showSuccess('Contact added. Consent remains unknown until recorded.');
    }
  }

  async function openDetails(contact: Contact) {
    setError('');
    try { setDetails(await api<ContactDetails>(`/api/internal/contacts/${contact.id}/details`)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load contact details.'); }
  }

  async function reloadDetails() {
    if (!details) return;
    try { setDetails(await api<ContactDetails>(`/api/internal/contacts/${details.contact.id}/details`)); refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not refresh contact details.'); }
  }

  async function changeArchive(contact: Contact) {
    const action = contact.archivedAt ? 'restore' : 'archive';
    if (!window.confirm(`${action === 'archive' ? 'Archive' : 'Restore'} ${name(contact)}? ${action === 'archive' ? 'The contact will remain saved and can be restored later.' : 'The contact will return to active contacts.'}`)) return;
    setError('');
    try {
      await api(`/api/internal/contacts/${contact.id}${action === 'archive' ? '' : '/restore'}`, { method: action === 'archive' ? 'DELETE' : 'POST' });
      refresh(); showSuccess(action === 'archive' ? 'Contact archived.' : 'Contact restored.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : `Could not ${action} contact.`); }
  }

  async function bulkChange(restore: boolean) {
    if (!selected.length) return;
    const action = restore ? 'restore' : 'archive';
    if (!window.confirm(`${action === 'archive' ? 'Archive' : 'Restore'} ${selected.length} selected contacts?`)) return;
    setBulkBusy(true); setError('');
    try {
      const result = await api<{ changed: number }>(`/api/internal/contacts/bulk/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: selected }) });
      setSelected([]); refresh(); showSuccess(`${result.changed} contact${result.changed === 1 ? '' : 's'} ${action === 'archive' ? 'archived' : 'restored'}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : `Could not ${action} selected contacts.`); }
    finally { setBulkBusy(false); }
  }

  async function saveList(value: string) {
    if (listDialog === 'edit' && activeList) await api(`/api/internal/contacts/contact-lists/${activeList.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: value }) });
    else await api('/api/internal/contacts/contact-lists', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: value }) });
    setListDialog(null); setActiveList(undefined); refresh(); showSuccess(listDialog === 'edit' ? 'List renamed.' : 'List created.');
  }

  async function deleteList(list: ContactListRow) {
    if (!window.confirm(`Delete “${list.name}”? Contacts will remain in your address book and only this list membership will be removed.`)) return;
    try { await api(`/api/internal/contacts/contact-lists/${list.id}`, { method: 'DELETE' }); refresh(); showSuccess('List deleted. Contacts were kept.'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not delete this list.'); }
  }

  function toggleSelected(id: string) { setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : current.length < 100 ? [...current, id] : current); }
  const allVisibleSelected = Boolean(contacts?.data.length && contacts.data.every((contact) => selected.includes(contact.id)));

  return <div className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[.15em] text-[var(--brand-teal)]">Workspace</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--brand-navy)]">Contacts</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">Manage contact details, lists and channel consent.</p></div><div className="flex flex-wrap gap-2"><button onClick={() => setImportOpen(true)} className="secondary-button"><Icon name="upload" size={17} />Import CSV</button>{view === 'contacts' ? <button onClick={() => { setActiveContact(null); setContactDialog('add'); }} className="primary-button"><Icon name="plus" size={17} />Add contact</button> : <button onClick={() => { setActiveList(undefined); setListDialog('create'); }} className="primary-button"><Icon name="plus" size={17} />Create list</button>}</div></div>
    {error && <div role="alert" className="rounded-xl border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-sm text-[var(--status-error)]">{error}</div>}{notice && <div role="status" className="rounded-xl border border-[#abefc6] bg-[#ecfdf3] px-4 py-3 text-sm text-[var(--status-success)]">{notice}</div>}
    <div className="flex gap-2 border-b border-[var(--border)]"><button className={`border-b-2 px-3 py-3 text-sm font-semibold ${view === 'contacts' ? 'border-[var(--brand-teal)] text-[var(--brand-teal)]' : 'border-transparent text-[var(--text-secondary)]'}`} onClick={() => setView('contacts')}>Contacts</button><button className={`border-b-2 px-3 py-3 text-sm font-semibold ${view === 'lists' ? 'border-[var(--brand-teal)] text-[var(--brand-teal)]' : 'border-transparent text-[var(--text-secondary)]'}`} onClick={() => setView('lists')}>Contact lists</button></div>
    {view === 'contacts' ? <>
      <section aria-label="Contact overview" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{[['Total contacts', stats?.total], ['Active', stats?.active], ['Archived', stats?.archived], ['With phone', stats?.withPhone], ['With email', stats?.withEmail]].map(([label, value]) => <div key={String(label)} className="card px-4 py-4"><p className="text-xs font-medium text-[var(--text-secondary)]">{label}</p><p className="mt-2 text-2xl font-semibold text-[var(--brand-navy)]">{loading && value === undefined ? '—' : value ?? 0}</p></div>)}</section>
      <section className="card overflow-hidden"><div className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] p-4"><label className="min-w-[220px] flex-1"><span className="sr-only">Search contacts by name, phone or email</span><input className="field" placeholder="Search name, phone or email" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} /></label><select aria-label="Archived status" className="field sm:w-40" value={status} onChange={(event) => { setStatus(event.target.value as typeof status); setPage(1); setSelected([]); }}><option value="active">Active contacts</option><option value="archived">Archived contacts</option><option value="all">All contacts</option></select><select aria-label="Contact list filter" className="field sm:w-48" value={listId} onChange={(event) => { setListId(event.target.value); setPage(1); setSelected([]); }}><option value="">All lists</option>{listOptions.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}</select><select aria-label="Available contact method" className="field sm:w-44" value={method} onChange={(event) => { setMethod(event.target.value); setPage(1); }}><option value="">Any method</option><option value="phone">Has phone</option><option value="email">Has email</option><option value="both">Phone and email</option><option value="either">Phone or email</option><option value="none">No contact method</option></select></div>
        {selected.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-page)] px-4 py-3"><p className="text-sm font-semibold">{selected.length} selected{selected.length === 100 ? ' · maximum 100' : ''}</p><button className="secondary-button text-xs" disabled={bulkBusy} onClick={() => void bulkChange(status === 'archived')}>{bulkBusy ? 'Working…' : status === 'archived' ? 'Restore selected' : 'Archive selected'}</button></div>}
        <div className="overflow-x-auto"><table className="w-full min-w-[1100px] text-left text-sm"><thead className="bg-[var(--surface-page)] text-xs text-[var(--text-secondary)]"><tr><th className="w-10 px-4 py-3"><input type="checkbox" aria-label="Select visible contacts" checked={allVisibleSelected} onChange={(event) => setSelected((current) => event.target.checked ? [...new Set([...current, ...(contacts?.data.map((contact) => contact.id) ?? [])])].slice(0, 100) : current.filter((id) => !contacts?.data.some((contact) => contact.id === id)))} /></th><th className="px-4 py-3">Name</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Lists</th><th className="px-4 py-3">Consent</th><th className="px-4 py-3">Date added</th><th className="px-4 py-3">Actions</th></tr></thead><tbody>{contacts?.data.map((contact) => <tr key={contact.id} className="border-t border-[var(--border)] align-top"><td className="px-4 py-3"><input type="checkbox" aria-label={`Select ${name(contact)}`} checked={selected.includes(contact.id)} onChange={() => toggleSelected(contact.id)} /></td><td className="px-4 py-3"><button className="font-semibold text-[var(--brand-teal)] hover:underline" onClick={() => void openDetails(contact)}>{name(contact)}</button>{contact.archivedAt && <span className="ml-2 rounded-full bg-[var(--surface-muted)] px-2 py-1 text-[10px] text-[var(--text-secondary)]">Archived</span>}</td><td className="px-4 py-3">{contact.phone || '—'}</td><td className="px-4 py-3">{contact.email || '—'}</td><td className="max-w-48 px-4 py-3"><div className="flex flex-wrap gap-1">{contact.lists?.length ? contact.lists.map((list) => <button key={list.id} className="rounded-full bg-[var(--brand-teal-soft)] px-2 py-1 text-[10px] font-semibold text-[var(--brand-teal)]" onClick={() => setMembersListId(list.id)}>{list.name}</button>) : <span className="text-[var(--text-secondary)]">—</span>}</div></td><td className="px-4 py-3"><div className="flex flex-wrap gap-1" title="Consent is separate from contact details"><span className="text-[10px]">SMS</span><ConsentBadge state={contact.consents?.sms} /><span className="text-[10px]">WA</span><ConsentBadge state={contact.consents?.whatsapp} /><span className="text-[10px]">Email</span><ConsentBadge state={contact.consents?.email} /></div></td><td className="whitespace-nowrap px-4 py-3 text-xs text-[var(--text-secondary)]">{date(contact.createdAt)}</td><td className="px-4 py-3"><div className="flex flex-wrap gap-1"><button className="text-xs font-semibold text-[var(--brand-teal)]" onClick={() => void openDetails(contact)}>Details</button><button className="text-xs font-semibold text-[var(--text-body)]" onClick={() => { setActiveContact(contact); setContactDialog('edit'); }}>Edit</button><button className="text-xs font-semibold text-[var(--status-error)]" onClick={() => void changeArchive(contact)}>{contact.archivedAt ? 'Restore' : 'Archive'}</button></div></td></tr>)}</tbody></table>{loading && <p className="p-10 text-center text-sm text-[var(--text-secondary)]">Loading contacts…</p>}{!loading && contacts?.data.length === 0 && <div className="p-12 text-center"><p className="font-semibold text-[var(--text-primary)]">{search || listId || method ? 'No contacts match these filters.' : 'No contacts yet.'}</p><p className="mt-1 text-sm text-[var(--text-secondary)]">Add a contact or import a CSV to get started.</p></div>}{!contacts && !loading && <p className="p-8 text-center text-sm text-[var(--text-secondary)]">Contact data could not be loaded.</p>}{contacts && contacts.pagination.pageCount > 1 && <Pager page={page} pageCount={contacts.pagination.pageCount} onPage={(value) => { setPage(value); setSelected([]); }} />}</div></section>
    </> : <section className="card overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4"><div><h2 className="font-semibold text-[var(--text-primary)]">Your contact lists</h2><p className="mt-1 text-xs text-[var(--text-secondary)]">Organize contacts into reusable audiences.</p></div><button className="primary-button" onClick={() => { setActiveList(undefined); setListDialog('create'); }}><Icon name="plus" size={16} />Create list</button></div><div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-[var(--surface-page)] text-xs text-[var(--text-secondary)]"><tr><th className="px-5 py-3">List</th><th className="px-5 py-3">Members</th><th className="px-5 py-3">Active</th><th className="px-5 py-3">Created</th><th className="px-5 py-3">Actions</th></tr></thead><tbody>{lists?.data.map((list) => <tr key={list.id} className="border-t border-[var(--border)]"><td className="px-5 py-4"><button onClick={() => setMembersListId(list.id)} className="font-semibold text-[var(--brand-teal)] hover:underline">{list.name}</button>{list.description && <p className="mt-1 text-xs text-[var(--text-secondary)]">{list.description}</p>}</td><td className="px-5 py-4">{list.memberCount}</td><td className="px-5 py-4">{list.activeMemberCount}</td><td className="px-5 py-4 text-xs text-[var(--text-secondary)]">{date(list.createdAt)}</td><td className="px-5 py-4"><div className="flex gap-3"><button className="text-xs font-semibold text-[var(--brand-teal)]" onClick={() => { setActiveList(list); setListDialog('edit'); }}>Rename</button><button className="text-xs font-semibold text-[var(--status-error)]" onClick={() => void deleteList(list)}>Delete</button></div></td></tr>)}</tbody></table>{loading && <p className="p-10 text-center text-sm text-[var(--text-secondary)]">Loading lists…</p>}{!loading && lists?.data.length === 0 && <p className="p-10 text-center text-sm text-[var(--text-secondary)]">No lists yet. Create a list to group contacts.</p>}{lists && lists.pagination.pageCount > 1 && <Pager page={listPage} pageCount={lists.pagination.pageCount} onPage={setListPage} />}</div></section>}
    {contactDialog && <Modal title={contactDialog === 'edit' ? 'Edit contact' : 'Add a contact'} onClose={() => setContactDialog(null)}><ContactForm contact={contactDialog === 'edit' ? activeContact ?? undefined : undefined} lists={listOptions} onSave={saveContact} onCancel={() => setContactDialog(null)} /></Modal>}
    {details && <ContactDetailsPanel details={details} onClose={() => setDetails(null)} onChanged={() => void reloadDetails()} onEdit={() => { setActiveContact(details.contact); setDetails(null); setContactDialog('edit'); }} />}
    {listDialog && <ListForm list={activeList} onSave={saveList} onCancel={() => setListDialog(null)} />}
    {membersListId && <ContactListDialog listId={membersListId} onClose={() => setMembersListId('')} onChanged={refresh} />}
    {importOpen && <ImportWizard lists={listOptions} onClose={() => setImportOpen(false)} onImported={() => { refresh(); showSuccess('CSV import completed.'); }} />}
  </div>;
}
