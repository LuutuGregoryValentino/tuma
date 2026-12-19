import type { ReactNode } from 'react';
import Link from 'next/link';
import { NavBar } from '@/components/nav-bar';
import { Icon } from '@/components/icons';

export function AuthFrame({ children, heading, description, footer, accent }: { children: ReactNode; heading: string; description: string; footer: ReactNode; accent: string }) {
  return <div className="min-h-screen bg-white"><NavBar /><main className="mx-auto grid min-h-[calc(100vh-73px)] max-w-7xl items-center gap-10 px-5 py-8 sm:px-8 lg:grid-cols-[1.05fr_.95fr] lg:gap-16 lg:py-14">
    <section className="relative hidden min-h-[610px] overflow-hidden rounded-[28px] bg-[var(--season-winter)] p-10 md:block lg:p-14">
      <div className="relative z-10 max-w-lg"><div className="mb-8 inline-flex items-center gap-2 rounded-full border border-white bg-white/80 px-3 py-1.5 text-xs font-semibold text-[var(--season-evergreen)]"><Icon name="sparkle" size={15} /> A little more warmth this season</div><p className="text-sm font-semibold uppercase tracking-[.18em] text-[var(--brand-teal)]">Thoughtful communication</p><h2 className="mt-4 text-4xl font-semibold leading-tight tracking-tight text-[var(--brand-navy)] lg:text-5xl">Good conversations move everything forward.</h2><p className="mt-5 max-w-md text-base leading-7 text-[var(--text-secondary)]">Bring your customer communication into one clear, calm workspace.</p></div>
      <div aria-hidden="true" className="pointer-events-none absolute bottom-6 right-0 h-40 w-44 bg-contain bg-right-bottom bg-no-repeat opacity-90 [background-image:url('/decorations/christmas-sprig.svg')] lg:bottom-10 lg:h-48 lg:w-56" />
      <div aria-hidden="true" className="absolute -bottom-20 -left-16 size-64 rounded-full border-[28px] border-white/60" />
      <div className="absolute bottom-10 left-10 z-10 flex items-center gap-3 rounded-2xl border border-white bg-white/85 p-4 shadow-sm lg:left-14"><span className="grid size-10 place-items-center rounded-xl bg-[var(--season-soft-gold)] text-[var(--season-evergreen)]"><Icon name="sparkle" /></span><div><p className="text-sm font-semibold text-[var(--brand-navy)]">A clearer way to reach people</p><p className="mt-0.5 text-xs text-[var(--text-secondary)]">Welcome to Tuma</p></div></div>
    </section>
    <section className="mx-auto w-full max-w-[440px] py-7 lg:py-0"><div className="mb-8 md:hidden"><p className="text-sm font-semibold uppercase tracking-[.16em] text-[var(--brand-teal)]">Tuma workspace</p></div><p className="text-sm font-semibold text-[var(--brand-teal)]">{accent}</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--brand-navy)]">{heading}</h1><p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">{description}</p>{children}<p className="mt-7 text-center text-sm text-[var(--text-secondary)]">{footer}</p><div className="mt-9 flex justify-center"><Link href="/" className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--brand-teal)]">Tuma home</Link></div></section>
  </main></div>;
}
