'use client';

import { useEffect, useState } from 'react';

type AbuseReport = {
  id: string;
  campaignId: string;
  senderUserId: string;
  senderEmail: string;
  campaignName: string;
  channel: string;
  category: string;
  description: string | null;
  reporterIdentityAvailable: boolean;
  status: 'pending' | 'investigating' | 'resolved' | 'dismissed';
  decision: 'confirmed' | 'not_substantiated' | 'inconclusive' | null;
  investigationNotes: string | null;
  reportedAt: string;
  reviewedByEmail: string | null;
};

type ReportDraft = { status: AbuseReport['status']; decision: string; notes: string };

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store', headers: { 'content-type': 'application/json', ...init?.headers } });
  if (!response.ok) {
    const result = await response.json().catch(() => null) as { message?: string } | null;
    throw new Error(result?.message ?? `Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

export function AdminAbuseReports() {
  const [reports, setReports] = useState<AbuseReport[]>([]);
  const [drafts, setDrafts] = useState<Record<string, ReportDraft>>({});
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    const result = await requestJson<{ data: AbuseReport[] }>('/api/internal/admin/trust-safety/abuse-reports');
    setReports(result.data);
    setDrafts(Object.fromEntries(result.data.map((report) => [report.id, {
      status: report.status,
      decision: report.decision ?? '',
      notes: report.investigationNotes ?? '',
    }])));
  }

  useEffect(() => {
    let active = true;
    void requestJson<{ data: AbuseReport[] }>('/api/internal/admin/trust-safety/abuse-reports')
      .then((result) => {
        if (!active) return;
        setReports(result.data);
        setDrafts(Object.fromEntries(result.data.map((report) => [report.id, {
          status: report.status, decision: report.decision ?? '', notes: report.investigationNotes ?? '',
        }])));
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load abuse reports.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function change(id: string, field: keyof ReportDraft, value: string) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], [field]: value } as ReportDraft }));
  }

  async function save(report: AbuseReport) {
    const draft = drafts[report.id];
    if (draft.status === 'resolved' && !draft.decision) {
      setError('Choose a decision before resolving a report.');
      return;
    }
    setBusy(report.id);
    setError('');
    setNotice('');
    try {
      await requestJson(`/api/internal/admin/trust-safety/abuse-reports/${report.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: draft.status, ...(draft.decision ? { decision: draft.decision } : {}), investigationNotes: draft.notes }),
      });
      await load();
      setNotice('Investigation update saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update the report.');
    } finally {
      setBusy(null);
    }
  }

  async function flagSender(report: AbuseReport) {
    setBusy(report.id);
    setError('');
    setNotice('');
    try {
      await requestJson(`/api/internal/admin/trust-safety/senders/${report.senderUserId}/review-flags`, {
        method: 'POST',
        body: JSON.stringify({ reportId: report.id, reason: 'Flagged for administrative review of reported abuse.' }),
      });
      setFlagged((current) => new Set(current).add(report.id));
      setNotice('Sender flagged for Trust & Safety review. No account suspension was applied.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not flag the sender.');
    } finally {
      setBusy(null);
    }
  }

  return <section className="mt-8 rounded-xl border border-slate-200 bg-white p-6">
    <div><h2 className="font-semibold">Recipient abuse reports</h2><p className="mt-1 text-sm text-slate-600">Reporter contact details are not shown here. Only administrator-confirmed findings affect risk scoring.</p></div>
    {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {loading ? <p className="mt-5 text-sm text-slate-500">Loading abuse reports…</p> : reports.length === 0 ? <p className="mt-5 text-sm text-slate-500">No abuse reports have been submitted.</p> : <div className="mt-5 space-y-4">
      {reports.map((report) => {
        const draft = drafts[report.id] ?? { status: report.status, decision: report.decision ?? '', notes: report.investigationNotes ?? '' };
        return <article key={report.id} className="rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold">{report.campaignName}</h3><p className="mt-1 text-xs text-slate-600">{report.senderEmail} · {report.channel.toUpperCase()} · {report.category.replaceAll('_', ' ')} · {new Date(report.reportedAt).toLocaleString()}</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold">{report.status}</span></div>
          {report.description && <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{report.description}</p>}
          <p className="mt-2 text-xs text-slate-500">{report.reporterIdentityAvailable ? 'Linked recipient record (contact details hidden)' : 'No recipient identity was linked'}{report.reviewedByEmail ? ` · Last reviewed by ${report.reviewedByEmail}` : ''}</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">Status
              <select value={draft.status} onChange={(event) => change(report.id, 'status', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                <option value="pending">Pending</option><option value="investigating">Investigating</option><option value="resolved">Resolved</option><option value="dismissed">Dismissed</option>
              </select>
            </label>
            <label className="text-sm font-medium">Decision
              <select value={draft.decision} onChange={(event) => change(report.id, 'decision', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                <option value="">Not decided</option><option value="confirmed">Confirmed abuse</option><option value="not_substantiated">Not substantiated</option><option value="inconclusive">Inconclusive</option>
              </select>
            </label>
          </div>
          <label className="mt-3 block text-sm font-medium">Investigation notes
            <textarea value={draft.notes} onChange={(event) => change(report.id, 'notes', event.target.value)} maxLength={4000} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          <div className="mt-3 flex flex-wrap gap-3">
            <button disabled={busy === report.id} onClick={() => void save(report)} className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy === report.id ? 'Saving…' : 'Save investigation'}</button>
            <button disabled={busy === report.id || flagged.has(report.id)} onClick={() => void flagSender(report)} className="rounded-lg border border-amber-400 px-4 py-2 text-sm font-semibold text-amber-900 disabled:opacity-50">{flagged.has(report.id) ? 'Sender flagged' : 'Flag sender for review'}</button>
          </div>
        </article>;
      })}
    </div>}
  </section>;
}
