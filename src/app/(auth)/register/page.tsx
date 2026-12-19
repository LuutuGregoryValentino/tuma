import Link from 'next/link';
import { AuthFrame } from '@/components/auth-frame';
import { Icon } from '@/components/icons';

export default function RegisterPage() {
  return <AuthFrame heading="Create your account" description="Set up your workspace and start connecting with your customers." accent="A better way to communicate" footer={<>Already have an account? <Link className="font-semibold text-[var(--brand-teal)] hover:text-[var(--brand-teal-hover)]" href="/login">Log in</Link></>}>
    <form action="/api/auth/register" method="post" className="mt-8 space-y-4">
      <label className="block text-sm font-semibold text-[var(--text-body)]">Your name<input required name="name" autoComplete="name" placeholder="Name" className="field mt-2" /></label>
      <label className="block text-sm font-semibold text-[var(--text-body)]">Email address<input required type="email" name="email" autoComplete="email" placeholder="you@company.com" className="field mt-2" /></label>
      <label className="block text-sm font-semibold text-[var(--text-body)]">Password<input required minLength={12} type="password" name="password" autoComplete="new-password" placeholder="At least 12 characters" className="field mt-2" /><span className="mt-2 block text-xs font-normal text-[var(--text-secondary)]">Use 12–128 characters for your password.</span></label>
      <button className="primary-button w-full py-3">Create account <Icon name="arrow" size={17} /></button>
    </form>
  </AuthFrame>;
}
