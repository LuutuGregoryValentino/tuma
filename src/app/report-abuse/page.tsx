'use client';

import { useState } from 'react';

const categories = [
  ['unsolicited_messaging', 'Unsolicited messaging'],
  ['misleading_content', 'Misleading content'],
  ['harassment', 'Harassment'],
  ['impersonation', 'Impersonation'],
  ['other', 'Other'],
] as const;

export default function ReportAbusePage() {
  const [campaignId, setCampaignId] = useState('');
  const [channel, setChannel] = useState<'sms' | 'whatsapp' | 'email'>('sms');
  const [category, setCategory] = useState<(typeof categories)[number][0]>('unsolicited_messaging');
  const [reportingIdentity, setReportingIdentity] = useState('');
  const [description, setDescription] = useState('');
  const [requestSuppression, setRequestSuppression] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSubmitted(false);
    try {
      const response = await fetch('/api/abuse-reports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          campaignId,
          channel,
          category,
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(reportingIdentity.trim() ? { reportingIdentity: reportingIdentity.trim() } : {}),
          requestSuppression,
        }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(result?.message ?? `Report submission failed (${response.status}).`);
      }
      setSubmitted(true);
      setDescription('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Report submission failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="mx-auto min-h-screen max-w-2xl px-5 py-12">
    <p className="text-sm font-semibold uppercase tracking-widest text-emerald-800">Tuma recipient support</p>
    <h1 className="mt-2 text-3xl font-semibold">Report an unwanted message</h1>
    <p className="mt-3 text-sm leading-6 text-slate-600">Share the campaign reference and channel so our Trust &amp; Safety team can investigate. Reports do not change anyone’s consent or automatically suspend a sender.</p>
    <form onSubmit={submit} className="mt-8 space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      <label className="block text-sm font-medium">Campaign reference
        <input required value={campaignId} onChange={(event) => setCampaignId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" placeholder="Campaign ID from the message" />
      </label>
      <label className="block text-sm font-medium">Affected channel
        <select value={channel} onChange={(event) => setChannel(event.target.value as typeof channel)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
          <option value="sms">SMS</option><option value="whatsapp">WhatsApp</option><option value="email">Email</option>
        </select>
      </label>
      <label className="block text-sm font-medium">Report category
        <select value={category} onChange={(event) => setCategory(event.target.value as typeof category)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
          {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="block text-sm font-medium">Your {channel === 'email' ? 'email address' : 'phone number'} (optional)
        <input value={reportingIdentity} onChange={(event) => setReportingIdentity(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" autoComplete={channel === 'email' ? 'email' : 'tel'} />
        <span className="mt-1 block text-xs font-normal text-slate-500">Used only to match the recipient record for duplicate prevention or the optional channel suppression request. The address itself is not stored or shown to administrators.</span>
      </label>
      <label className="block text-sm font-medium">Description (optional)
        <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} rows={4} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
      </label>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" checked={requestSuppression} onChange={(event) => setRequestSuppression(event.target.checked)} className="mt-1" />
        <span>Stop further messages to my matching recipient record on this channel. This adds a separate suppression and does not grant, change, or override consent.</span>
      </label>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {submitted && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Your report was submitted. If your identity matched a recipient record, your requested channel suppression was applied.</p>}
      <button disabled={busy} className="rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Submitting…' : 'Submit report'}</button>
    </form>
  </main>;
}
