'use client';

import { useEffect, useState } from 'react';

type Review = {
  campaignId: string;
  ownerUserId: string;
  senderEmail: string;
  name: string;
  channels: string[];
  riskHeld: boolean;
  accountability: Record<string, unknown>;
  declarationId: string | null;
  declarationVersion: string | null;
  senderDeclaration: Record<string, unknown> | null;
  declarationRecordedAt: string | null;
  assessmentId: string | null;
  riskScore: number | null;
  riskLevel: string | null;
  recommendedAction: string | null;
  flags: Array<{ code: string; explanation: string; points: number; hardRestriction: boolean }> | null;
  assessedAt: string | null;
  assessmentCurrent: boolean | null;
};
type Detail = { declarations: Array<{ id: string; declarationVersion: string; campaignUpdatedAt: string; declaration: Record<string, unknown>; recordedAt: string; recordedIp: string | null }>; assessments: Array<{ id: string; riskScore: number; riskLevel: string; recommendedAction: string; flags: Review['flags']; assessedAt: string; isHeld: boolean }>; consentEvidence: Array<{ contactId: string; channel: string; state: string | null; source: string | null; dateObtained: string | null; purpose: string | null; evidence: Record<string, unknown> | null; latestEventType: string | null; latestEventSource: string | null; latestEventEvidence: Record<string, unknown> | null; latestEventDateObtained: string | null; recordedByUserId: string | null; recordedAt: string | null }> };

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Request failed (${response.status}).`);
  return response.json() as Promise<T>;
}

export function AdminTrustSafety() {
  const [rows, setRows] = useState<Review[]>([]);
  const [details, setDetails] = useState<Record<string, Detail>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void getJson<{ data: Review[] }>('/api/internal/admin/trust-safety/campaigns')
      .then((result) => { if (active) setRows(result.data); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load campaign reviews.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function toggle(campaignId: string) {
    if (details[campaignId]) { setDetails((current) => { const next = { ...current }; delete next[campaignId]; return next; }); return; }
    try { const data = await getJson<Detail>(`/api/internal/admin/trust-safety/campaigns/${campaignId}`); setDetails((current) => ({ ...current, [campaignId]: data })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load review details.'); }
  }

  return <section className="mt-8 rounded-xl border border-slate-200 bg-white p-6"><div><h2 className="font-semibold">Campaign accountability reviews</h2><p className="mt-1 text-sm text-slate-600">Declarations and consent evidence are visible to authorized administrators for review.</p></div>
    {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {loading ? <p className="mt-5 text-sm text-slate-500">Loading campaign reviews…</p> : rows.length === 0 ? <p className="mt-5 text-sm text-slate-500">No campaign reviews are available.</p> : <div className="mt-5 space-y-3">{rows.map((row) => <article key={row.campaignId} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-900">{row.name}</h3><p className="mt-1 text-xs text-slate-600">{row.senderEmail} · Channels: {row.channels.map((channel) => channel.toUpperCase()).join(', ') || 'None'}</p></div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${row.riskHeld ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>{row.riskHeld ? 'Held' : 'Not held'}</span></div>
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3"><p><strong>Purpose:</strong> {String(row.accountability?.purpose || 'Not provided')}</p><p><strong>Contact source:</strong> {String(row.accountability?.contactSource || 'Not provided')}</p><p><strong>Lawful basis:</strong> {String(row.accountability?.lawfulBasisType || 'Not provided')}</p><p><strong>Evidence retained:</strong> {row.accountability?.evidenceRetained === true ? 'Yes' : row.accountability?.evidenceRetained === false ? 'No' : 'Not stated'}</p><p><strong>Risk:</strong> {row.riskScore === null ? 'Not assessed' : `${row.riskScore}/100 · ${row.riskLevel}`}</p><p><strong>Next action:</strong> {row.recommendedAction || 'Assessment required'}{row.assessmentId && !row.assessmentCurrent ? ' · stale assessment' : ''}</p></div>
      <button className="mt-3 text-sm font-semibold text-emerald-800 underline" onClick={() => void toggle(row.campaignId)}>{details[row.campaignId] ? 'Hide review records' : 'View declarations, flags and channel evidence'}</button>
      {details[row.campaignId] && <div className="mt-4 space-y-4 border-t border-slate-200 pt-4"><section><h4 className="text-sm font-semibold">Sender declarations</h4>{details[row.campaignId].declarations.map((item) => <div key={item.id} className="mt-2 rounded-lg bg-slate-50 p-3 text-xs"><p>{item.declarationVersion} · campaign version {new Date(item.campaignUpdatedAt).toLocaleString()} · recorded {new Date(item.recordedAt).toLocaleString()} · recorded IP: {item.recordedIp || 'unavailable'}</p><pre className="mt-2 whitespace-pre-wrap break-words">{JSON.stringify(item.declaration, null, 2)}</pre></div>)}{!details[row.campaignId].declarations.length && <p className="mt-1 text-xs text-slate-500">No declaration recorded.</p>}</section>
        <section><h4 className="text-sm font-semibold">Risk flags</h4>{details[row.campaignId].assessments[0]?.flags?.length ? <ul className="mt-2 space-y-1 text-xs">{(details[row.campaignId].assessments[0].flags ?? []).map((flag) => <li key={flag.code}>{flag.explanation} ({flag.points ? `+${flag.points}` : 'restriction'})</li>)}</ul> : <p className="mt-1 text-xs text-slate-500">No risk flags recorded.</p>}</section>
        <section><h4 className="text-sm font-semibold">Assigned channel consent evidence</h4>{details[row.campaignId].consentEvidence.length ? <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr><th className="p-2">Contact reference</th><th className="p-2">Channel</th><th className="p-2">State</th><th className="p-2">Source</th><th className="p-2">Obtained</th><th className="p-2">Purpose</th><th className="p-2">Latest event evidence</th><th className="p-2">Recorded by / at</th></tr></thead><tbody>{details[row.campaignId].consentEvidence.map((item) => <tr key={`${item.contactId}-${item.channel}`} className="border-t border-slate-200"><td className="p-2 font-mono">{item.contactId}</td><td className="p-2">{item.channel.toUpperCase()}</td><td className="p-2">{item.state || 'unknown'}</td><td className="p-2">{item.latestEventSource || item.source || '—'}</td><td className="p-2">{item.latestEventDateObtained || item.dateObtained || '—'}</td><td className="p-2">{item.purpose || '—'}</td><td className="max-w-64 p-2">{JSON.stringify(item.latestEventEvidence || item.evidence || {})}</td><td className="p-2">{item.recordedByUserId || '—'}<br />{item.recordedAt ? new Date(item.recordedAt).toLocaleString() : '—'}</td></tr>)}</tbody></table></div> : <p className="mt-1 text-xs text-slate-500">No channel assignments or consent evidence.</p>}</section></div>}
    </article>)}</div>}
  </section>;
}
