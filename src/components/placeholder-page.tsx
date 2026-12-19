import Link from 'next/link';
import { Icon } from '@/components/icons';

export function PlaceholderPage({ title, description }: { title: string; description: string }) {
  return <div className="mx-auto max-w-3xl"><p className="text-xs font-semibold uppercase tracking-[.15em] text-[var(--brand-teal)]">Workspace</p><h2 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--brand-navy)]">{title}</h2><p className="mt-3 max-w-2xl text-base leading-7 text-[var(--text-secondary)]">{description}</p><section className="card mt-8 px-6 py-12 text-center sm:px-10"><span className="mx-auto grid size-12 place-items-center rounded-2xl bg-[var(--brand-teal-soft)] text-[var(--brand-teal)]"><Icon name="sparkle" /></span><h3 className="mt-4 text-lg font-semibold text-[var(--text-primary)]">This space is being prepared</h3><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[var(--text-secondary)]">The Tuma workspace is in its early stages. This area will be ready as the product takes shape.</p><Link href="/dashboard" className="secondary-button mt-5">Back to overview <Icon name="arrow" size={16} /></Link></section></div>;
}
