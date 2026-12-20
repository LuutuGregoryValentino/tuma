'use client';

import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';

type Contact = { id: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; createdAt: string };
type ContactConsentState = { channel: 'sms' | 'whatsapp' | 'email'; state: 'unknown' | 'opted_in' | 'opted_out'; source: string | null; dateObtained: string | null; purpose: string | null; evidence: Record<string, unknown>; updatedAt: string | null };
type ContactConsentEvent = { id: string; channel: string; eventType: string; source: string; evidence: Record<string, unknown>; dateObtained: string | null; purpose: string | null; recordedByUserId: string | null; recordedAt: string };
type ContactDetails = { consents: ContactConsentState[]; consentHistory: ContactConsentEvent[] };
export type ContactList = { id: string; name: string };
type Page<T> = { data: T[]; pagination: { page: number; limit: number; total: number; pageCount: number } };
type Summary = { totalRows: number; validRows: number; duplicateRows: number; invalidRows: number; excludedRows: number; rowsNeedingAttention: number; importedContacts?: number; skippedDuplicates?: number; invalidOrExcludedRows?: number; contactsAssignedToList?: number; contactListId?: string | null };
type Mapping = { firstName: number | null; lastName: number | null; phone: number | null; email: number | null };
type ImportRow = { rowNumber: number; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; status: 'valid' | 'duplicate' | 'invalid'; excluded: boolean; reasons: string[]; warnings: string[]; duplicateMatches: Array<{ type: 'row' | 'contact'; rowNumber?: number; name?: string; matchedOn: string[] }> };
type ImportPreview = { id: string; originalFilename: string; rowCount: number; status: 'review' | 'completed' | 'cancelled'; headers: string[]; mappings: Mapping; summary: Summary; rows: ImportRow[]; pagination: Page<ImportRow>['pagination'] };
type ImportResult = Summary & { results?: ImportRow[] };

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
    const message = Array.isArray(body?.message) ? body.message.join(' ') : body?.message;
    throw new Error(message || `Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

const fieldLabels: Array<{ key: keyof Mapping; label: string; required: boolean }> = [
  { key: 'firstName', label: 'First name', required: false },
  { key: 'lastName', label: 'Last name', required: false },
  { key: 'phone', label: 'Phone number', required: false },
  { key: 'email', label: 'Email address', required: false },
];
const filters = [{ id: 'all', label: 'All' }, { id: 'valid', label: 'Valid' }, { id: 'duplicate', label: 'Duplicates' }, { id: 'invalid', label: 'Invalid' }] as const;

function StatusBadge({ status }: { status: ImportRow['status'] }) {
  const styles = status === 'valid'
    ? 'bg-[#eaf6ed] text-[var(--status-success)]'
    : status === 'duplicate'
      ? 'bg-[#fff4e5] text-[var(--status-warning)]'
      : 'bg-[#fef0ef] text-[var(--status-error)]';
  const label = status === 'valid' ? 'Valid' : status === 'duplicate' ? 'Possible duplicate' : 'Invalid';
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${styles}`}>{label}</span>;
}

function Pagination({ page, pageCount, onPage }: { page: number; pageCount: number; onPage: (page: number) => void }) {
  return <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-3"><p className="text-xs text-[var(--text-secondary)]">Page {page} of {Math.max(pageCount, 1)}</p><div className="flex gap-2"><button className="secondary-button px-3 py-2 text-xs disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button><button className="secondary-button px-3 py-2 text-xs disabled:opacity-40" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>Next</button></div></div>;
}

function ContactConsentPanel({ contact, onClose }: { contact: Contact; onClose: () => void }) {
  const [details, setDetails] = useState<ContactDetails | null>(null);
  const [channel, setChannel] = useState<'sms' | 'whatsapp' | 'email'>('sms');
  const [eventType, setEventType] = useState<'granted' | 'withdrawn'>('granted');
  const [source, setSource] = useState('');
  const [dateObtained, setDateObtained] = useState('');
  const [purpose, setPurpose] = useState('');
  const [evidenceReference, setEvidenceReference] = useState('');
  const [evidenceDescription, setEvidenceDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    void requestJson<ContactDetails>(`/api/internal/contacts/${contact.id}/details`)
      .then((result) => { if (active) setDetails(result); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load consent records.'); });
    return () => { active = false; };
  }, [contact.id, reload]);

  async function record(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source.trim()) { setError('Enter where this consent information came from.'); return; }
    const action = eventType === 'granted' ? 'record an opt-in' : 'record an opt-out';
    if (!window.confirm(`Confirm that you want to ${action} for ${channel.toUpperCase()}? This records the information you provide; it does not verify its validity.`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await requestJson(`/api/internal/contacts/${contact.id}/consent-events`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel, eventType, source: source.trim(), ...(dateObtained ? { dateObtained } : {}), ...(purpose.trim() ? { purpose: purpose.trim() } : {}), ...(evidenceReference.trim() ? { evidenceReference: evidenceReference.trim() } : {}), ...(evidenceDescription.trim() ? { evidenceDescription: evidenceDescription.trim() } : {}) }),
      });
      setNotice(`${channel.toUpperCase()} ${eventType === 'granted' ? 'opt-in' : 'opt-out'} recorded.`);
      setSource(''); setDateObtained(''); setPurpose(''); setEvidenceReference(''); setEvidenceDescription('');
      setReload((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record this consent event.'); }
    finally { setBusy(false); }
  }

  return <div className="fixed inset-0 z-[75] overflow-y-auto bg-[#101828]/55 p-3 sm:p-5"><section role="dialog" aria-modal="true" aria-labelledby="consent-panel-title" className="mx-auto my-4 w-full max-w-3xl rounded-2xl bg-white p-5 shadow-2xl sm:p-7"><div className="flex items-start justify-between gap-4"><div><h3 id="consent-panel-title" className="text-xl font-semibold text-[var(--brand-navy)]">Channel consent evidence</h3><p className="mt-1 text-sm text-[var(--text-secondary)]">{[contact.firstName, contact.lastName].filter(Boolean).join(' ') || 'Unnamed contact'} · Consent is separate for each channel.</p></div><button onClick={onClose} className="secondary-button">Close</button></div>
    {error && <p role="alert" className="mt-4 rounded-lg bg-[#fef3f2] p-3 text-sm text-[var(--status-error)]">{error}</p>}{notice && <p role="status" className="mt-4 rounded-lg bg-[#ecfdf3] p-3 text-sm text-[var(--status-success)]">{notice}</p>}
    <section className="mt-5 rounded-xl border border-[var(--border)] p-4"><h4 className="text-sm font-semibold">Current states</h4><div className="mt-3 grid gap-2 sm:grid-cols-3">{details?.consents.map((item) => <div key={item.channel} className="rounded-lg bg-[var(--surface-page)] p-3"><p className="text-xs font-semibold uppercase">{item.channel}</p><p className="mt-1 text-sm font-semibold">{item.state.replace('_', ' ')}</p><p className="mt-1 text-xs text-[var(--text-secondary)]">{item.source || 'No source recorded'}</p></div>)}</div></section>
    <form onSubmit={record} className="mt-5 rounded-xl border border-[var(--border)] p-4"><h4 className="text-sm font-semibold">Record an explicit consent event</h4><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold">Channel<select className="field mt-1" value={channel} onChange={(event) => setChannel(event.target.value as typeof channel)}><option value="sms">SMS</option><option value="whatsapp">WhatsApp</option><option value="email">Email</option></select></label><label className="text-xs font-semibold">Event<select className="field mt-1" value={eventType} onChange={(event) => setEventType(event.target.value as typeof eventType)}><option value="granted">Opt-in recorded</option><option value="withdrawn">Opt-out / withdrawal</option></select></label><label className="text-xs font-semibold">Source<input required maxLength={100} className="field mt-1" value={source} onChange={(event) => setSource(event.target.value)} placeholder="Web form, paper form, user request…" /></label><label className="text-xs font-semibold">Date obtained, if known<input type="date" className="field mt-1" value={dateObtained} onChange={(event) => setDateObtained(event.target.value)} /></label><label className="text-xs font-semibold sm:col-span-2">Purpose / communication category<input maxLength={500} className="field mt-1" value={purpose} onChange={(event) => setPurpose(event.target.value)} /></label><label className="text-xs font-semibold">Evidence reference<input maxLength={500} className="field mt-1" value={evidenceReference} onChange={(event) => setEvidenceReference(event.target.value)} /></label><label className="text-xs font-semibold">Evidence description<input maxLength={2000} className="field mt-1" value={evidenceDescription} onChange={(event) => setEvidenceDescription(event.target.value)} /></label></div><p className="mt-3 text-xs text-[var(--text-secondary)]">This creates a new channel-specific history record. It will not change any other channel. An opt-out remains in force until a separately recorded event changes that channel state.</p><button className="primary-button mt-4" disabled={busy}>{busy ? 'Recording…' : eventType === 'granted' ? 'Record opt-in' : 'Record withdrawal'}</button></form>
    <section className="mt-5"><h4 className="text-sm font-semibold">Consent history</h4><div className="mt-2 max-h-56 overflow-auto rounded-lg border border-[var(--border)]">{details?.consentHistory.map((item) => <div key={item.id} className="border-b border-[var(--border)] p-3 text-xs last:border-0"><p className="font-semibold">{item.channel.toUpperCase()} · {item.eventType} · {new Date(item.recordedAt).toLocaleString()}</p><p className="mt-1 text-[var(--text-secondary)]">Source: {item.source} · Obtained: {item.dateObtained || 'unknown'} · Purpose: {item.purpose || 'not recorded'}</p><p className="mt-1 text-[var(--text-secondary)]">{String(item.evidence.reference || item.evidence.description || 'No evidence reference recorded')} · Recorded by {item.recordedByUserId || 'unavailable'}</p></div>)}{details && details.consentHistory.length === 0 && <p className="p-4 text-sm text-[var(--text-secondary)]">No consent events recorded.</p>}</div></section>
  </section></div>;
}

export function ImportWizard({ onClose, lists, onImported }: { onClose: () => void; lists: ContactList[]; onImported: () => void }) {
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [batch, setBatch] = useState<ImportPreview | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [mapping, setMapping] = useState<Mapping>({ firstName: null, lastName: null, phone: null, email: null });
  const [filter, setFilter] = useState<(typeof filters)[number]['id']>('all');
  const [rowPage, setRowPage] = useState(1);
  const [destination, setDestination] = useState<'none' | 'existing' | 'new'>('none');
  const [listId, setListId] = useState('');
  const [newListName, setNewListName] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadRows = useCallback(async (id: string, page: number, rowFilter: typeof filter) => {
    const data = await requestJson<Pick<ImportPreview, 'rows' | 'pagination'>>(`/api/internal/contacts/imports/${id}/rows?page=${page}&limit=50&status=${rowFilter}`);
    setRows(data.rows);
    setRowPage(page);
    setBatch((current) => current ? { ...current, pagination: data.pagination } : current);
  }, []);

  async function run(action: () => Promise<void>) {
    setLoading(true);
    setError('');
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Something went wrong. Please try again.'); }
    finally { setLoading(false); }
  }

  async function startPreview() {
    if (!file) { setError('Choose a CSV file first.'); return; }
    if (!file.name.toLowerCase().endsWith('.csv')) { setError('Choose a file with the .csv extension.'); return; }
    if (file.size > 5 * 1024 * 1024) { setError('The file must be 5 MB or smaller.'); return; }
    await run(async () => {
      const form = new FormData();
      form.append('file', file);
      const preview = await requestJson<ImportPreview>('/api/internal/contacts/imports/preview', { method: 'POST', body: form });
      setBatch(preview);
      setMapping(preview.mappings);
      setRows(preview.rows);
      setStep(1);
    });
  }

  async function saveMapping() {
    if (Object.values(mapping).filter((index) => index !== null).some((index, position, list) => list.indexOf(index) !== position)) {
      setError('Map each CSV column to at most one field.');
      return;
    }
    if (!batch) return;
    await run(async () => {
      const updated = await requestJson<ImportPreview>(`/api/internal/contacts/imports/${batch.id}/review`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mappings: mapping }) });
      setBatch(updated);
      setStep(2);
      setFilter('all');
      await loadRows(batch.id, 1, 'all');
    });
  }

  async function updateRow(change: { rowNumber: number; firstName?: string | null; lastName?: string | null; phone?: string | null; email?: string | null; excluded?: boolean }) {
    if (!batch) return;
    await run(async () => {
      const updated = await requestJson<ImportPreview>(`/api/internal/contacts/imports/${batch.id}/review`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes: [change] }) });
      setBatch(updated);
      await loadRows(batch.id, rowPage, filter);
    });
  }

  async function selectFilter(nextFilter: typeof filter) {
    if (!batch) return;
    setFilter(nextFilter);
    setError('');
    try { await loadRows(batch.id, 1, nextFilter); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load these rows.'); }
  }

  async function confirmImport() {
    if (!batch) return;
    if (destination === 'existing' && !listId) { setError('Choose a contact list.'); return; }
    if (destination === 'new' && !newListName.trim()) { setError('Enter a name for the new list.'); return; }
    await run(async () => {
      const body = destination === 'existing' ? { listId }
        : destination === 'new' ? { createListName: newListName.trim() } : {};
      const completed = await requestJson<ImportResult>(`/api/internal/contacts/imports/${batch.id}/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      setResult(completed);
      setStep(4);
      onImported();
    });
  }

  async function closeWizard() {
    if (batch?.status === 'review') {
      await run(async () => { await requestJson(`/api/internal/contacts/imports/${batch.id}/cancel`, { method: 'POST' }); onClose(); });
    } else onClose();
  }

  const steps = ['Upload', 'Map columns', 'Review', 'Confirm', 'Results'];
  const summary = batch?.summary;
  const progress = batch?.pagination;

  return <div className="fixed inset-0 z-[80] overflow-y-auto bg-[#101828]/55 p-2 sm:p-5" role="presentation">
    <section role="dialog" aria-modal="true" aria-labelledby="import-title" className="mx-auto my-2 flex min-h-[calc(100vh-1rem)] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl sm:my-5 sm:min-h-[calc(100vh-2.5rem)]">
      <header className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4 sm:px-7"><div><p className="text-xs font-semibold uppercase tracking-[.14em] text-[var(--brand-teal)]">Contacts</p><h2 id="import-title" className="mt-1 text-xl font-semibold text-[var(--brand-navy)]">Import contacts</h2></div><button onClick={closeWizard} disabled={loading} className="grid size-9 shrink-0 place-items-center rounded-xl border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-50" aria-label="Close import"><Icon name="close" size={18} /></button></header>
      <nav aria-label="Import steps" className="overflow-x-auto border-b border-[var(--border)] px-5 sm:px-7"><ol className="flex min-w-[620px] items-center gap-0">{steps.map((label, index) => <li key={label} className={`relative flex flex-1 items-center gap-2 py-4 text-xs font-semibold ${step === index ? 'text-[var(--brand-teal)]' : step > index ? 'text-[var(--text-body)]' : 'text-[var(--text-secondary)]'}`}><span className={`grid size-6 shrink-0 place-items-center rounded-full border ${step >= index ? 'border-[var(--brand-teal)] bg-[var(--brand-teal)] text-white' : 'border-[var(--border)]'}`}>{step > index ? '✓' : index + 1}</span>{label}{index < steps.length - 1 && <span className="absolute left-[calc(100%-1.5rem)] right-1 top-1/2 h-px bg-[var(--border)]" />}</li>)}</ol></nav>
      <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-7 sm:py-8">
        {error && <div role="alert" className="mb-5 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-sm text-[var(--status-error)]">{error}</div>}
        {step === 0 && <div className="mx-auto max-w-2xl"><h3 className="text-lg font-semibold text-[var(--brand-navy)]">Choose a CSV file</h3><p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">Start with a spreadsheet saved as CSV. Tuma will check your columns and show you a preview before adding anyone.</p><label onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); const dropped = event.dataTransfer.files[0]; if (dropped) setFile(dropped); }} className={`mt-6 flex min-h-64 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-10 text-center ${dragging ? 'border-[var(--brand-teal)] bg-[var(--brand-teal-soft)]' : 'border-[var(--border)] bg-[var(--surface-page)]'}`}><input type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /><span className="grid size-14 place-items-center rounded-2xl bg-white text-[var(--brand-teal)] shadow-sm"><Icon name="upload" size={24} /></span><span className="mt-4 text-sm font-semibold text-[var(--text-primary)]">{file ? file.name : 'Drop your CSV here or choose a file'}</span><span className="mt-1 text-xs text-[var(--text-secondary)]">CSV only · Up to 5 MB · Maximum 10,000 contacts</span><span className="secondary-button mt-4 px-4 py-2 text-xs">Choose CSV</span></label><div className="mt-5 rounded-xl bg-[var(--brand-teal-soft)] px-4 py-3 text-sm leading-6 text-[var(--text-body)]">Your file is used to prepare a preview. The original file is not stored.</div></div>}

        {step === 1 && batch && <div className="mx-auto max-w-3xl"><h3 className="text-lg font-semibold text-[var(--brand-navy)]">Match your columns</h3><p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">We made our best guess from your headers. Check the matches before reviewing. Any columns you leave unmatched are kept as custom contact fields.</p><div className="mt-5 overflow-hidden rounded-2xl border border-[var(--border)]"><div className="grid grid-cols-[1fr_1fr] gap-4 bg-[var(--surface-page)] px-4 py-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]"><span>Tuma field</span><span>Your CSV column</span></div>{fieldLabels.map((field) => <label key={field.key} className="grid grid-cols-[1fr_1fr] items-center gap-4 border-t border-[var(--border)] px-4 py-3 text-sm"><span className="font-semibold text-[var(--text-body)]">{field.label}</span><select className="field py-2 text-sm" value={mapping[field.key] ?? ''} onChange={(event) => setMapping((current) => ({ ...current, [field.key]: event.target.value === '' ? null : Number(event.target.value) }))}><option value="">Not mapped</option>{batch.headers.map((header, index) => <option key={`${header}-${index}`} value={index}>{header}</option>)}</select></label>)}</div><p className="mt-4 text-xs leading-5 text-[var(--text-secondary)]">At least one valid phone number or email address is needed for each contact. Phone numbers without a country code are interpreted as Ugandan numbers.</p></div>}

        {step === 2 && batch && <div><div className="flex flex-wrap items-end justify-between gap-4"><div><h3 className="text-lg font-semibold text-[var(--brand-navy)]">Review your contacts</h3><p className="mt-1 text-sm text-[var(--text-secondary)]">Possible duplicates are skipped by default. Edit a row and leave the field to recheck it.</p></div><p className="text-xs text-[var(--text-secondary)]">{batch.originalFilename}</p></div><div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5">{[['Total rows', summary?.totalRows ?? 0, 'text-[var(--text-primary)]'], ['Ready', summary?.validRows ?? 0, 'text-[var(--status-success)]'], ['Duplicates', summary?.duplicateRows ?? 0, 'text-[var(--status-warning)]'], ['Invalid', summary?.invalidRows ?? 0, 'text-[var(--status-error)]'], ['Need attention', summary?.rowsNeedingAttention ?? 0, 'text-[var(--text-body)]']].map(([label, value, color]) => <div key={String(label)} className="rounded-xl border border-[var(--border)] bg-white p-3"><p className="text-xs text-[var(--text-secondary)]">{label}</p><p className={`mt-1 text-xl font-semibold ${color}`}>{value}</p></div>)}</div><div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Filter imported rows">{filters.map((item) => <button key={item.id} role="tab" aria-selected={filter === item.id} onClick={() => selectFilter(item.id)} className={`rounded-full px-3 py-2 text-xs font-semibold ${filter === item.id ? 'bg-[var(--brand-navy)] text-white' : 'bg-[var(--surface-muted)] text-[var(--text-body)] hover:bg-[#e4e7ec]'}`}>{item.label}{item.id === 'valid' ? ` · ${summary?.validRows ?? 0}` : item.id === 'duplicate' ? ` · ${summary?.duplicateRows ?? 0}` : item.id === 'invalid' ? ` · ${summary?.invalidRows ?? 0}` : ''}</button>)}</div><div className="mt-3 overflow-x-auto rounded-2xl border border-[var(--border)]"><table className="w-full min-w-[1000px] border-collapse text-left text-sm"><thead className="bg-[var(--surface-page)] text-xs text-[var(--text-secondary)]"><tr><th className="px-3 py-3 font-semibold">Row</th><th className="px-3 py-3 font-semibold">First name</th><th className="px-3 py-3 font-semibold">Last name</th><th className="px-3 py-3 font-semibold">Phone</th><th className="px-3 py-3 font-semibold">Email</th><th className="px-3 py-3 font-semibold">Check</th><th className="px-3 py-3 font-semibold">Include</th></tr></thead><tbody>{rows.map((row) => <tr key={row.rowNumber} className={`border-t border-[var(--border)] align-top ${row.excluded ? 'bg-[var(--surface-page)] opacity-60' : ''}`}><td className="px-3 py-3 text-xs text-[var(--text-secondary)]">{row.rowNumber}</td>{(['firstName', 'lastName', 'phone', 'email'] as const).map((field) => <td key={field} className="px-2 py-2"><input key={`${row.rowNumber}-${field}-${row[field] ?? ''}`} defaultValue={row[field] ?? ''} aria-label={`Row ${row.rowNumber} ${field}`} onBlur={(event) => { const value = event.currentTarget.value.trim() || null; if (value !== row[field]) updateRow({ rowNumber: row.rowNumber, [field]: value }); }} className="field min-w-40 px-2.5 py-2 text-xs" /></td>)}<td className="max-w-56 px-3 py-3"><StatusBadge status={row.status} />{(row.reasons.length > 0 || row.warnings.length > 0) && <details className="mt-2 text-xs text-[var(--text-secondary)]"><summary className="cursor-pointer font-medium">{row.excluded ? 'Excluded' : 'Why flagged?'}</summary><ul className="mt-1 list-disc space-y-1 pl-4">{row.reasons.concat(row.warnings).map((reason) => <li key={reason}>{reason}</li>)}</ul></details>}</td><td className="px-3 py-3"><label className="flex items-center gap-2 text-xs font-medium text-[var(--text-body)]"><input type="checkbox" checked={!row.excluded} onChange={(event) => updateRow({ rowNumber: row.rowNumber, excluded: !event.target.checked })} />Include</label></td></tr>)}</tbody></table>{rows.length === 0 && <div className="px-4 py-10 text-center text-sm text-[var(--text-secondary)]">No rows in this group.</div>}{progress && <Pagination page={progress.page} pageCount={progress.pageCount} onPage={(page) => loadRows(batch.id, page, filter)} />}</div><p className="mt-3 text-xs text-[var(--text-secondary)]">Extra CSV columns are saved as custom fields. Consent stays unknown; a contact detail does not grant permission to message.</p></div>}

        {step === 3 && batch && <div className="mx-auto max-w-2xl"><h3 className="text-lg font-semibold text-[var(--brand-navy)]">Choose where contacts should go</h3><p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">You can keep contacts unassigned or add the imported contacts to one list.</p><div className="mt-5 space-y-3"><label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] p-4"><input type="radio" name="destination" checked={destination === 'none'} onChange={() => setDestination('none')} className="mt-1" /><span><span className="block text-sm font-semibold text-[var(--text-primary)]">No list</span><span className="mt-1 block text-xs text-[var(--text-secondary)]">Import contacts into your address book only.</span></span></label><label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] p-4"><input type="radio" name="destination" checked={destination === 'existing'} onChange={() => setDestination('existing')} className="mt-1" /><span className="block flex-1"><span className="block text-sm font-semibold text-[var(--text-primary)]">Add to an existing list</span>{destination === 'existing' && <select className="field mt-3" value={listId} onChange={(event) => setListId(event.target.value)}><option value="">Select a list</option>{lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}</select>}{destination === 'existing' && lists.length === 0 && <span className="mt-2 block text-xs text-[var(--text-secondary)]">You do not have any lists yet.</span>}</span></label><label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] p-4"><input type="radio" name="destination" checked={destination === 'new'} onChange={() => setDestination('new')} className="mt-1" /><span className="block flex-1"><span className="block text-sm font-semibold text-[var(--text-primary)]">Create a new list</span>{destination === 'new' && <input className="field mt-3" value={newListName} maxLength={100} placeholder="For example, Event attendees" onChange={(event) => setNewListName(event.target.value)} />}</span></label></div><div className="mt-5 rounded-xl bg-[var(--surface-page)] p-4 text-sm leading-6 text-[var(--text-body)]">Ready to import <strong>{summary?.validRows ?? 0}</strong> contacts. <strong>{summary?.duplicateRows ?? 0}</strong> possible duplicates will be skipped, and invalid or excluded rows will not be added.</div></div>}

        {step === 4 && batch && result && <div className="mx-auto max-w-2xl py-4"><span className="grid size-14 place-items-center rounded-2xl bg-[#eaf6ed] text-2xl font-bold text-[var(--status-success)]">✓</span><h3 className="mt-5 text-2xl font-semibold text-[var(--brand-navy)]">Import complete</h3><p className="mt-2 text-sm text-[var(--text-secondary)]">Your CSV has been processed. Here’s the summary.</p><div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">{[['CSV rows', result.totalRows], ['Imported', result.importedContacts], ['Duplicates skipped', result.skippedDuplicates], ['Invalid or excluded', result.invalidOrExcludedRows]].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-[var(--border)] p-4"><p className="text-xs text-[var(--text-secondary)]">{label}</p><p className="mt-2 text-xl font-semibold text-[var(--text-primary)]">{value ?? 0}</p></div>)}</div>{result.contactsAssignedToList ? <p className="mt-4 text-sm text-[var(--text-body)]">{result.contactsAssignedToList} contacts were added to the selected list.</p> : null}<a href={`/api/internal/contacts/imports/${batch.id}/report`} className="secondary-button mt-6">Download import report <Icon name="arrow" size={16} /></a></div>}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-white px-5 py-4 sm:px-7">{step < 4 ? <button className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50" disabled={loading} onClick={closeWizard}>{batch ? 'Cancel import' : 'Close'}</button> : <span />}
        <div className="flex gap-2">{step === 1 && <button className="secondary-button" disabled={loading} onClick={() => setStep(0)}>Back</button>}{step === 2 && <button className="secondary-button" disabled={loading} onClick={() => setStep(1)}>Back to mapping</button>}{step === 3 && <button className="secondary-button" disabled={loading} onClick={() => setStep(2)}>Back to review</button>}{step === 0 && <button className="primary-button" disabled={!file || loading} onClick={startPreview}>{loading ? 'Reading CSV…' : 'Upload and preview'} <Icon name="arrow" size={16} /></button>}{step === 1 && <button className="primary-button" disabled={loading} onClick={saveMapping}>{loading ? 'Checking rows…' : 'Review contacts'} <Icon name="arrow" size={16} /></button>}{step === 2 && <button className="primary-button" disabled={loading || (summary?.validRows ?? 0) === 0} onClick={() => setStep(3)}>Choose destination <Icon name="arrow" size={16} /></button>}{step === 3 && <button className="primary-button" disabled={loading || (summary?.validRows ?? 0) === 0} onClick={confirmImport}>{loading ? 'Importing…' : 'Confirm import'} <Icon name="arrow" size={16} /></button>}{step === 4 && <button className="primary-button" onClick={onClose}>Done</button>}</div>
      </footer>
    </section>
  </div>;
}

export function ContactsWorkspace() {
  const [contacts, setContacts] = useState<Page<Contact> | null>(null);
  const [lists, setLists] = useState<ContactList[]>([]);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [savingContact, setSavingContact] = useState(false);
  const [consentContact, setConsentContact] = useState<Contact | null>(null);

  useEffect(() => { const timer = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 250); return () => clearTimeout(timer); }, [searchInput]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const load = async () => {
      try {
        const query = new URLSearchParams({ page: String(page), limit: '25' });
        if (search) query.set('q', search);
        const [contactsResult, listsResult] = await Promise.all([
          requestJson<Page<Contact>>(`/api/internal/contacts?${query}`, { signal: controller.signal }),
          requestJson<Page<ContactList>>('/api/internal/contacts/contact-lists?page=1&limit=100', { signal: controller.signal }),
        ]);
        if (!active) return;
        setContacts(contactsResult);
        setLists(listsResult.data);
        setError('');
      } catch (cause) {
        if (active && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load contacts.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; controller.abort(); };
  }, [page, search, refreshKey]);

  async function addContact(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingContact(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      await requestJson('/api/internal/contacts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ firstName: String(form.get('firstName') ?? '').trim() || null, lastName: String(form.get('lastName') ?? '').trim() || null, phone: String(form.get('phone') ?? '').trim() || null, email: String(form.get('email') ?? '').trim() || null }) });
      setAddOpen(false);
      setRefreshKey((key) => key + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not add this contact.'); }
    finally { setSavingContact(false); }
  }

  return <div className="space-y-6"><div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[.15em] text-[var(--brand-teal)]">Workspace</p><h2 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--brand-navy)]">Contacts</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">Keep your customer details organized and ready for the right conversations.</p></div><div className="flex gap-2"><button onClick={() => setAddOpen(true)} className="secondary-button"><Icon name="plus" size={17} />Add contact</button><button onClick={() => setImportOpen(true)} className="primary-button"><Icon name="upload" size={17} />Import contacts</button></div></div>
    {error && <div role="alert" className="rounded-xl border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-sm text-[var(--status-error)]">{error}</div>}
    <section className="card overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] px-5 py-4"><div><h3 className="font-semibold text-[var(--text-primary)]">Your contacts</h3><p className="mt-1 text-xs text-[var(--text-secondary)]">{contacts?.pagination.total ?? 0} contacts</p></div><label className="relative w-full sm:max-w-xs"><span className="sr-only">Search contacts</span><input className="field py-2.5 pl-3 text-sm" placeholder="Search name, phone or email" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} /></label></div><div className="overflow-x-auto"><table className="w-full min-w-[680px] border-collapse text-left text-sm"><thead className="bg-[var(--surface-page)] text-xs text-[var(--text-secondary)]"><tr><th className="px-5 py-3 font-semibold">Name</th><th className="px-5 py-3 font-semibold">Phone</th><th className="px-5 py-3 font-semibold">Email</th><th className="px-5 py-3 font-semibold">Added</th><th className="px-5 py-3 font-semibold">Consent</th></tr></thead><tbody>{contacts?.data.map((contact) => <tr key={contact.id} className="border-t border-[var(--border)]"><td className="px-5 py-3 font-semibold text-[var(--text-primary)]">{[contact.firstName, contact.lastName].filter(Boolean).join(' ') || 'Unnamed contact'}</td><td className="px-5 py-3 text-[var(--text-body)]">{contact.phone || '—'}</td><td className="px-5 py-3 text-[var(--text-body)]">{contact.email || '—'}</td><td className="px-5 py-3 text-xs text-[var(--text-secondary)]">{new Date(contact.createdAt).toLocaleDateString()}</td><td className="px-5 py-3"><button className="text-xs font-semibold text-[var(--brand-teal)]" onClick={() => setConsentContact(contact)}>Record evidence</button></td></tr>)}</tbody></table>{loading ? <div className="px-5 py-12 text-center text-sm text-[var(--text-secondary)]">Loading contacts…</div> : !contacts?.data.length ? <div className="px-5 py-14 text-center"><span className="mx-auto grid size-12 place-items-center rounded-2xl bg-[var(--brand-teal-soft)] text-[var(--brand-teal)]"><Icon name="contacts" /></span><p className="mt-4 text-sm font-semibold text-[var(--text-primary)]">{search ? 'No contacts match your search' : 'Your contact list is empty'}</p><p className="mt-1 text-sm text-[var(--text-secondary)]">{search ? 'Try a different name, phone number or email.' : 'Add a contact or import a CSV to get started.'}</p></div> : null}</div>{contacts && contacts.pagination.pageCount > 1 && <Pagination page={page} pageCount={contacts.pagination.pageCount} onPage={setPage} />}</section>

    {consentContact && <ContactConsentPanel contact={consentContact} onClose={() => setConsentContact(null)} />}
    {addOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-[#101828]/55 p-4"><section role="dialog" aria-modal="true" aria-labelledby="add-contact-title" className="my-auto w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"><div className="flex items-start justify-between"><div><h3 id="add-contact-title" className="text-xl font-semibold text-[var(--brand-navy)]">Add a contact</h3><p className="mt-1 text-sm text-[var(--text-secondary)]">Enter a name and at least one way to reach them.</p></div><button onClick={() => setAddOpen(false)} aria-label="Close" className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"><Icon name="close" /></button></div><form className="mt-5 space-y-4" onSubmit={addContact}><label className="block text-sm font-semibold">First name<input name="firstName" maxLength={100} className="field mt-1.5" /></label><label className="block text-sm font-semibold">Last name<input name="lastName" maxLength={100} className="field mt-1.5" /></label><label className="block text-sm font-semibold">Phone<input name="phone" type="tel" maxLength={64} className="field mt-1.5" /></label><label className="block text-sm font-semibold">Email<input name="email" type="email" maxLength={254} className="field mt-1.5" /></label><div className="flex justify-end gap-2 pt-2"><button type="button" onClick={() => setAddOpen(false)} className="secondary-button">Cancel</button><button className="primary-button" disabled={savingContact}>{savingContact ? 'Saving…' : 'Save contact'}</button></div></form></section></div>}
    {importOpen && <ImportWizard lists={lists} onImported={() => setRefreshKey((key) => key + 1)} onClose={() => setImportOpen(false)} />}
  </div>;
}
