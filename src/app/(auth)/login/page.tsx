import Link from 'next/link';
import { AuthFrame } from '@/components/auth-frame';
import { Icon } from '@/components/icons';

export default function LoginPage() {
  return <AuthFrame heading="Welcome back" description="Log in to continue to your Tuma workspace." accent="Your workspace is waiting" footer={<>New to Tuma? <Link className="font-semibold text-[var(--brand-teal)] hover:text-[var(--brand-teal-hover)]" href="/register">Create an account</Link></>}>
    <form action="/api/auth/login" method="post" className="mt-8 space-y-5">
      <label className="block text-sm font-semibold text-[var(--text-body)]">Email address<input required type="email" name="email" autoComplete="email" placeholder="you@company.com" className="field mt-2" /></label>
      <label className="block text-sm font-semibold text-[var(--text-body)]">Password<input required type="password" name="password" autoComplete="current-password" placeholder="Enter your password" className="field mt-2" /></label>
      <button className="primary-button w-full py-3">Log in <Icon name="arrow" size={17} /></button>
    </form>
  </AuthFrame>;
}
