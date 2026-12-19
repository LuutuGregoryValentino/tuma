import Link from 'next/link';
import { Icon } from '@/components/icons';
import { getUserById, requireUser } from '@/lib/auth';

export default async function DashboardPage() {
  const session = await requireUser();
  const user = await getUserById(session.userId);

  return <div className="space-y-7">
    <section className="season-banner relative isolate overflow-hidden rounded-[24px] border border-[var(--border)] px-6 py-8 sm:px-9 sm:py-10">
      <div className="relative z-10 max-w-2xl"><p className="inline-flex items-center gap-2 rounded-full bg-white/85 px-3 py-1.5 text-xs font-semibold text-[var(--season-evergreen)]"><Icon name="sparkle" size={15} /> A warm welcome to Tuma</p><h2 className="mt-5 text-3xl font-semibold tracking-tight text-[var(--brand-navy)] sm:text-4xl">Welcome{user?.name ? `, ${user.name.split(' ')[0]}` : ''}.</h2><p className="mt-3 max-w-xl text-sm leading-6 text-[var(--text-body)] sm:text-base">Tuma helps you communicate with your customers clearly. Set up your contacts, then create your first campaign when you’re ready.</p><Link href="/campaigns" className="primary-button mt-6">Create a campaign <Icon name="arrow" size={17} /></Link></div>
      <div aria-hidden="true" className="pointer-events-none absolute -right-4 -top-2 h-44 w-52 bg-contain bg-right-top bg-no-repeat opacity-80 sm:right-4 sm:top-1 sm:h-56 sm:w-64 [background-image:url('/decorations/christmas-sprig.svg')]" />
      <div aria-hidden="true" className="absolute -bottom-20 right-20 -z-10 size-56 rounded-full bg-white/55" />
    </section>

    <div className="grid gap-6 xl:grid-cols-[1.2fr_.8fr]">
      <section className="card p-6 sm:p-7"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[.14em] text-[var(--brand-teal)]">Getting started</p><h3 className="mt-2 text-xl font-semibold text-[var(--brand-navy)]">Your contacts, all in one place</h3><p className="mt-2 max-w-xl text-sm leading-6 text-[var(--text-secondary)]">Add the people you want to reach. Your contact list will appear here once you get started.</p></div><span className="hidden size-11 shrink-0 place-items-center rounded-xl bg-[var(--brand-teal-soft)] text-[var(--brand-teal)] sm:grid"><Icon name="contacts" /></span></div>
        <div className="mt-6 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface-page)] px-5 py-7 text-center"><span className="mx-auto grid size-11 place-items-center rounded-full bg-white text-[var(--text-secondary)] shadow-sm"><Icon name="contacts" /></span><p className="mt-3 text-sm font-semibold text-[var(--text-primary)]">No contacts yet</p><p className="mt-1 text-sm text-[var(--text-secondary)]">Import or add contacts to prepare for your first campaign.</p><Link href="/contacts" className="secondary-button mt-4">Go to contacts <Icon name="arrow" size={16} /></Link></div>
      </section>
      <section className="card p-6 sm:p-7"><p className="text-xs font-semibold uppercase tracking-[.14em] text-[var(--brand-teal)]">Your account</p><h3 className="mt-2 text-xl font-semibold text-[var(--brand-navy)]">Workspace details</h3><dl className="mt-5 divide-y divide-[var(--border)]"><div className="py-3"><dt className="text-xs font-medium text-[var(--text-secondary)]">Name</dt><dd className="mt-1 text-sm font-semibold text-[var(--text-body)]">{user?.name ?? '—'}</dd></div><div className="py-3"><dt className="text-xs font-medium text-[var(--text-secondary)]">Email</dt><dd className="mt-1 break-all text-sm font-semibold text-[var(--text-body)]">{user?.email ?? '—'}</dd></div></dl></section>
    </div>

    <section className="card p-6 sm:p-7"><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[.14em] text-[var(--brand-teal)]">Campaign activity</p><h3 className="mt-2 text-xl font-semibold text-[var(--brand-navy)]">Your recent campaigns</h3></div><Link href="/campaigns" className="text-sm font-semibold text-[var(--brand-teal)] hover:text-[var(--brand-teal-hover)]">View campaigns <span aria-hidden="true">→</span></Link></div><div className="mt-5 rounded-2xl bg-[var(--surface-page)] px-5 py-8 text-center"><p className="text-sm font-semibold text-[var(--text-primary)]">Your campaign activity will show here</p><p className="mt-1 text-sm text-[var(--text-secondary)]">When you create a campaign, you’ll be able to follow its progress from this space.</p></div></section>
  </div>;
}
