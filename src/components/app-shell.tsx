'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Icon } from '@/components/icons';
import type { AppUser } from '@/lib/auth';

const navigation = [
  { label: 'Overview', href: '/dashboard', icon: 'overview' },
  { label: 'Contacts', href: '/contacts', icon: 'contacts' },
  { label: 'Campaigns', href: '/campaigns', icon: 'campaigns' },
  { label: 'Wallet', href: '/wallet', icon: 'wallet' },
  { label: 'Reports', href: '/reports', icon: 'reports' },
  { label: 'Settings', href: '/settings', icon: 'settings' },
] as const;

function Brand() {
  return <Link href="/dashboard" className="flex items-center gap-3" aria-label="Tuma overview"><span className="grid size-9 place-items-center rounded-xl bg-[#087F8C] text-lg font-bold text-white">t</span><span className="text-xl font-bold tracking-tight text-white">tuma<span className="text-[#8BD3D0]">.</span></span></Link>;
}

function Sidebar({ pathname, close }: { pathname: string; close?: () => void }) {
  return <div className="flex h-full flex-col bg-[#172B4D] px-4 py-5 text-white"><Brand /><div className="mb-3 mt-10 px-3 text-[11px] font-semibold uppercase tracking-[.16em] text-slate-400">Workspace</div><nav aria-label="Workspace navigation" className="space-y-1">{navigation.map((item) => {
    const active = item.href === '/dashboard' ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
    return <Link key={item.href} href={item.href} onClick={close} className="sidebar-link" aria-current={active ? 'page' : undefined}><Icon name={item.icon} size={18} />{item.label}</Link>;
  })}</nav><div className="mt-auto rounded-xl border border-white/10 bg-white/5 p-4"><p className="text-sm font-semibold text-white">Need a hand?</p><p className="mt-1 text-xs leading-5 text-slate-300">Your workspace is ready for its first campaign.</p></div></div>;
}

export function AppShell({ user, children }: { user: AppUser; children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const title = navigation.find((item) => item.href === '/dashboard' ? pathname === item.href : pathname.startsWith(item.href))?.label ?? 'Workspace';
  const initials = user.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'T';

  return <div className="min-h-screen bg-[var(--surface-page)] lg:flex">
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[252px] lg:block"><Sidebar pathname={pathname} /></aside>
    {mobileOpen && <div className="fixed inset-0 z-50 flex lg:hidden"><button className="absolute inset-0 bg-[#101828]/55" onClick={() => setMobileOpen(false)} aria-label="Close navigation" /><aside className="relative z-10 w-[280px] shadow-2xl"><Sidebar pathname={pathname} close={() => setMobileOpen(false)} /></aside></div>}
    <div className="min-w-0 flex-1 lg:pl-[252px]">
      <header className="sticky top-0 z-20 flex h-[72px] items-center justify-between border-b border-[var(--border)] bg-white/95 px-4 backdrop-blur-sm sm:px-7 lg:px-9">
        <div className="flex items-center gap-3"><button className="grid size-10 place-items-center rounded-xl border border-[var(--border)] text-[var(--text-body)] lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation" aria-expanded={mobileOpen}><Icon name="menu" /></button><div><p className="text-xs font-medium text-[var(--text-secondary)]">Tuma workspace</p><h1 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h1></div></div>
        <details className="group relative"><summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-xl p-1.5 hover:bg-[var(--surface-muted)]"><span className="grid size-10 place-items-center rounded-full bg-[var(--brand-teal-soft)] text-sm font-bold text-[var(--brand-teal)]">{initials}</span><span className="hidden text-left sm:block"><span className="block text-sm font-semibold text-[var(--text-primary)]">{user.name}</span><span className="block max-w-44 truncate text-xs text-[var(--text-secondary)]">{user.email}</span></span><Icon name="chevron" size={16} className="hidden text-[var(--text-secondary)] sm:block" /></summary><div className="absolute right-0 top-full z-40 mt-2 w-64 rounded-2xl border border-[var(--border)] bg-white p-4 shadow-xl"><p className="text-sm font-semibold text-[var(--text-primary)]">{user.name}</p><p className="mt-0.5 break-all text-xs text-[var(--text-secondary)]">{user.email}</p><p className="mt-3 border-t border-[var(--border)] pt-3 text-xs text-[var(--text-secondary)]">Workspace role <span className="float-right font-semibold capitalize text-[var(--text-body)]">{user.role}</span></p><form action="/api/auth/logout" method="post" className="mt-3"><button className="w-full rounded-lg border border-[var(--border)] px-3 py-2 text-left text-sm font-semibold text-[var(--text-body)] hover:bg-[var(--surface-muted)]">Log out</button></form></div></details>
      </header>
      <main className="mx-auto w-full max-w-[1440px] px-4 py-7 sm:px-7 sm:py-9 lg:px-10">{children}</main>
    </div>
  </div>;
}
