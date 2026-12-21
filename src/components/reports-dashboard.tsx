'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

type DeliveryCounts = { queued: number; sent: number; delivered: number; failed: number; unknown: number };
type Report = {
  range: { from: string; to: string };
  totals: DeliveryCounts & { campaigns: number; recipientsTargeted: number; excludedRecipients: number; deliverySuccessRate: number };
  channels: Array<DeliveryCounts & { channel: 'sms' | 'whatsapp' | 'email' }>;
  providers: Array<{ provider: string; channel: string; submitted: number; delivered: number; failed: number; unknown: number }>;
  emailFallbacks: number;
  activity: Array<{ date: string; queued: number; delivered: number; failed: number }>;
  campaigns: Array<{ id: string; name: string; status: string; channels: string[]; createdAt: string; dispatchedAt: string | null; recipientsTargeted: number; excludedRecipients: number; queued: number; sent: number; delivered: number; failed: number; unknown: number; providers: string[] }>;
};

function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function initialDates() { const end = new Date(); const start = new Date(end); start.setDate(start.getDate() - 29); return { from: localDate(start), to: localDate(end) }; }
function number(value: number) { return value.toLocaleString(); }
function card(label: string, value: string | number, detail?: string) {
  return <div key={label} className="rounded-2xl border border-[var(--border)] bg-white p-4 sm:p-5"><p className="text-sm text-[var(--text-secondary)]">{label}</p><p className="mt-2 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">{typeof value === 'number' ? number(value) : value}</p>{detail && <p className="mt-1 text-xs text-[var(--text-secondary)]">{detail}</p>}</div>;
}

export function ReportsDashboard() {
  const [dates, setDates] = useState(initialDates);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(dates);
    void fetch(`/api/internal/reports?${params}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => { if (!response.ok) { const body = await response.json().catch(() => null) as { message?: string } | null; throw new Error(body?.message ?? 'Could not load reports.'); } return response.json() as Promise<Report>; })
      .then(setReport)
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load reports.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [dates]);

  const activity = useMemo(() => {
    if (!report?.activity.length) return [];
    const byDate = new Map(report.activity.map((point) => [point.date.slice(0, 10), point]));
    const points: Array<{ date: string; queued: number; delivered: number; failed: number }> = [];
    const current = new Date(`${report.range.from}T00:00:00Z`); const end = new Date(`${report.range.to}T00:00:00Z`);
    while (current <= end && points.length < 367) {
      const date = current.toISOString().slice(0, 10); points.push(byDate.get(date) ?? { date, queued: 0, delivered: 0, failed: 0 }); current.setUTCDate(current.getUTCDate() + 1);
    }
    return points;
  }, [report]);
  const maxQueued = Math.max(1, ...activity.map((point) => point.queued));

  function updateDates(next: { from: string; to: string }) {
    setLoading(true); setError(''); setDates(next);
  }

  function preset(days: number) {
    const to = new Date(); const from = new Date(to); from.setDate(from.getDate() - days + 1);
    updateDates({ from: localDate(from), to: localDate(to) });
  }

  async function exportCsv() {
    setExporting(true); setNotice('');
    try {
      const params = new URLSearchParams(dates);
      const response = await fetch(`/api/internal/reports/export?${params}`, { cache: 'no-store' });
      if (!response.ok) { const body = await response.json().catch(() => null) as { message?: string } | null; throw new Error(body?.message ?? 'CSV export failed.'); }
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
      anchor.href = url; anchor.download = response.headers.get('content-disposition')?.match(/filename="?([^";]+)"?/i)?.[1] ?? 'tuma-reports.csv'; anchor.click(); URL.revokeObjectURL(url);
      setNotice('Report CSV downloaded.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'CSV export failed.'); }
    finally { setExporting(false); }
  }

  return <div className="space-y-7">
    <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-[.14em] text-[var(--brand-teal)]">Performance</p><h2 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)] sm:text-3xl">Reports &amp; analytics</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">Campaign activity and delivery outcomes from your Tuma workspace.</p></div>
      <button onClick={() => void exportCsv()} disabled={exporting || loading} className="secondary-button w-full sm:w-auto">{exporting ? 'Preparing CSV…' : 'Export CSV'}</button>
    </section>

    <section className="rounded-2xl border border-[var(--border)] bg-white p-4 sm:p-5" aria-label="Report date range">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between"><div><p className="text-sm font-semibold text-[var(--text-primary)]">Date range</p><div className="mt-3 flex flex-wrap gap-2">{[[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']].map(([days, label]) => <button key={days} type="button" onClick={() => preset(Number(days))} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${dates.from === (() => { const d = new Date(); d.setDate(d.getDate() - Number(days) + 1); return localDate(d); })() ? 'border-[var(--brand-teal)] bg-[var(--brand-teal-soft)] text-[var(--brand-teal)]' : 'border-[var(--border)] text-[var(--text-body)]'}`}>{label}</button>)}</div></div><div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="text-xs font-medium text-[var(--text-secondary)]">From<input type="date" className="field mt-1.5" value={dates.from} max={dates.to} onChange={(event) => updateDates({ ...dates, from: event.target.value })} /></label><label className="text-xs font-medium text-[var(--text-secondary)]">To<input type="date" className="field mt-1.5" value={dates.to} min={dates.from} max={localDate(new Date())} onChange={(event) => updateDates({ ...dates, to: event.target.value })} /></label></div></div>
    </section>

    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
    {loading && !report ? <div className="rounded-2xl border border-[var(--border)] bg-white p-12 text-center text-sm text-[var(--text-secondary)]">Loading workspace reports…</div> : report && <>
      <section aria-label="Report overview" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">{[
        card('Campaigns', report.totals.campaigns), card('Recipients targeted', report.totals.recipientsTargeted), card('Excluded recipients', report.totals.excludedRecipients), card('Queued', report.totals.queued), card('Sent', report.totals.sent), card('Delivered', report.totals.delivered), card('Failed', report.totals.failed), card('Unknown outcome', report.totals.unknown), card('Delivery success rate', `${(report.totals.deliverySuccessRate * 100).toFixed(1)}%`, 'Delivered ÷ resolved and unknown outcomes'),
      ]}</section>

      <section className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <div className="rounded-2xl border border-[var(--border)] bg-white p-5"><div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="font-semibold text-[var(--brand-navy)]">Campaign activity</h3><p className="mt-1 text-xs text-[var(--text-secondary)]">Messages queued per day · delivery failures shown in red</p></div><p className="text-xs text-[var(--text-secondary)]">{report.range.from} — {report.range.to}</p></div>{activity.length ? <div className="mt-5 overflow-x-auto pb-2"><div className="flex h-44 min-w-full items-end gap-1" style={{ minWidth: `${Math.max(activity.length * 8, 100)}px` }}>{activity.map((point) => <div key={point.date} title={`${point.date}: ${point.queued} queued, ${point.delivered} delivered, ${point.failed} failed`} className="group flex h-full min-w-2 flex-1 flex-col items-center justify-end"><div className="flex w-full max-w-5 flex-col justify-end overflow-hidden rounded-t-sm bg-[var(--brand-teal-soft)]" style={{ height: `${Math.max(point.queued ? 4 : 0, point.queued / maxQueued * 100)}%` }}><div className="mt-auto bg-[var(--status-error)]" style={{ height: `${point.queued ? point.failed / point.queued * 100 : 0}%` }} /></div><span className="mt-1 hidden text-[9px] text-[var(--text-secondary)] group-hover:block">{point.date.slice(5)}</span></div>)}</div><div className="mt-3 flex gap-4 text-xs text-[var(--text-secondary)]"><span><i className="mr-1 inline-block size-2 rounded-sm bg-[var(--brand-teal-soft)]" />Queued</span><span><i className="mr-1 inline-block size-2 rounded-sm bg-[var(--status-error)]" />Failed</span></div></div> : <p className="mt-7 rounded-xl bg-[var(--surface-page)] p-5 text-sm text-[var(--text-secondary)]">No delivery activity in this date range.</p>}</div>
        <div className="rounded-2xl border border-[var(--border)] bg-white p-5"><h3 className="font-semibold text-[var(--brand-navy)]">Channel performance</h3><p className="mt-1 text-xs text-[var(--text-secondary)]">Current delivery outcomes within this period</p><div className="mt-4 space-y-3">{(['sms', 'whatsapp', 'email'] as const).map((channel) => { const counts = report.channels.find((item) => item.channel === channel) ?? { queued: 0, sent: 0, delivered: 0, failed: 0, unknown: 0 }; return <div key={channel} className="rounded-xl bg-[var(--surface-page)] p-3"><div className="flex justify-between"><strong className="text-sm capitalize text-[var(--text-primary)]">{channel === 'sms' ? 'SMS' : channel === 'whatsapp' ? 'WhatsApp' : 'Email'}</strong><span className="text-xs text-[var(--text-secondary)]">{number(counts.queued + counts.sent + counts.delivered + counts.failed + counts.unknown)} messages</span></div><div className="mt-2 grid grid-cols-5 gap-1 text-center text-[10px] text-[var(--text-secondary)]">{[['Queued', counts.queued], ['Sent', counts.sent], ['Delivered', counts.delivered], ['Failed', counts.failed], ['Unknown', counts.unknown]].map(([label, value]) => <span key={String(label)}><strong className="block text-xs text-[var(--text-primary)]">{number(Number(value))}</strong>{label}</span>)}</div></div>; })}</div></div>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-white p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-[var(--brand-navy)]">Provider usage</h3><p className="mt-1 text-xs text-[var(--text-secondary)]">Submitted delivery records by provider and channel</p></div><div className="rounded-lg bg-[var(--surface-page)] px-3 py-2 text-xs text-[var(--text-secondary)]">Email fallbacks to SMTP2GO: <strong className="text-[var(--text-primary)]">{number(report.emailFallbacks)}</strong></div></div>{report.providers.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-xs text-[var(--text-secondary)]"><tr><th className="py-2">Provider</th><th>Channel</th><th>Submitted</th><th>Delivered</th><th>Failed</th><th>Unknown</th></tr></thead><tbody>{report.providers.map((row) => <tr key={`${row.channel}-${row.provider}`} className="border-t border-[var(--border)]"><td className="py-3 font-medium capitalize">{row.provider.replaceAll('_', ' ')}</td><td className="capitalize">{row.channel}</td><td>{number(row.submitted)}</td><td>{number(row.delivered)}</td><td>{number(row.failed)}</td><td>{number(row.unknown)}</td></tr>)}</tbody></table></div> : <p className="mt-4 rounded-xl bg-[var(--surface-page)] p-4 text-sm text-[var(--text-secondary)]">No provider deliveries in this date range.</p>}</section>

      <section className="rounded-2xl border border-[var(--border)] bg-white p-5"><div><h3 className="font-semibold text-[var(--brand-navy)]">Campaign performance</h3><p className="mt-1 text-xs text-[var(--text-secondary)]">Campaigns created in this period or with delivery activity during it.</p></div>{report.campaigns.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[1000px] text-left text-sm"><thead className="bg-[var(--surface-page)] text-xs text-[var(--text-secondary)]"><tr><th className="px-3 py-3">Campaign</th><th className="px-3 py-3">Status / channels</th><th className="px-3 py-3">Targeted / excluded</th><th className="px-3 py-3">Queued</th><th className="px-3 py-3">Submitted</th><th className="px-3 py-3">Delivered</th><th className="px-3 py-3">Failed / unknown</th><th className="px-3 py-3">Dispatch date</th><th className="px-3 py-3">Providers</th></tr></thead><tbody>{report.campaigns.map((campaign) => <tr key={campaign.id} className="border-t border-[var(--border)]"><td className="px-3 py-3"><Link href={`/campaigns?open=${encodeURIComponent(campaign.id)}`} className="font-semibold text-[var(--brand-teal)] hover:underline">{campaign.name}</Link><span className="mt-1 block text-[10px] text-[var(--text-secondary)]">Created {new Date(campaign.createdAt).toLocaleDateString()}</span></td><td className="px-3 py-3"><span className="capitalize">{campaign.status}</span><span className="mt-1 block text-xs text-[var(--text-secondary)]">{campaign.channels.join(', ').toUpperCase() || 'No channels'}</span></td><td className="px-3 py-3">{number(campaign.recipientsTargeted)} / {number(campaign.excludedRecipients)}</td><td className="px-3 py-3">{number(campaign.queued)}</td><td className="px-3 py-3">{number(campaign.sent)}</td><td className="px-3 py-3">{number(campaign.delivered)}</td><td className="px-3 py-3">{number(campaign.failed)} / {number(campaign.unknown)}</td><td className="px-3 py-3 text-xs">{campaign.dispatchedAt ? new Date(campaign.dispatchedAt).toLocaleDateString() : 'Not dispatched'}</td><td className="px-3 py-3 text-xs capitalize">{campaign.providers.length ? campaign.providers.map((provider) => provider.replaceAll('_', ' ')).join(', ') : '—'}</td></tr>)}</tbody></table></div> : <p className="mt-4 rounded-xl bg-[var(--surface-page)] p-5 text-sm text-[var(--text-secondary)]">No campaigns match this date range.</p>}</section>
    </>}
  </div>;
}
