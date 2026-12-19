import Link from "next/link";

export function NavBar({ signedIn = false }: { signedIn?: boolean }) {
  return (
    <header className="border-b border-[var(--border)] bg-white">
      <nav className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4 sm:px-8" aria-label="Main navigation">
        <Link href="/" className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-[var(--brand-navy)]"><span className="grid size-9 place-items-center rounded-xl bg-[var(--brand-teal)] text-white">t</span>tuma<span className="-ml-2 text-[var(--brand-teal)]">.</span></Link>
        <div className="flex items-center gap-4 text-sm font-semibold text-[var(--text-body)] sm:gap-6">
          {signedIn ? <><Link href="/dashboard" className="hover:text-[var(--brand-teal)]">Overview</Link><form action="/api/auth/logout" method="post"><button className="rounded-xl border border-[var(--border)] px-4 py-2.5 hover:bg-[var(--surface-muted)]">Log out</button></form></> : <><Link href="/login" className="hover:text-[var(--brand-teal)]">Log in</Link><Link href="/register" className="primary-button px-4 py-2.5">Get started</Link></>}
        </div>
      </nav>
    </header>
  );
}
