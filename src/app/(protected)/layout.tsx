import { AppShell } from '@/components/app-shell';
import { getUserById, requireUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function ProtectedLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const session = await requireUser();
  const user = await getUserById(session.userId);
  if (!user) return null;
  return <AppShell user={user}>{children}</AppShell>;
}
