import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Card } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/admin/kit';
import { logoutAll } from '../api';
import { Page } from './common';

export default function Security() {
  const { logout } = useAuth();
  const nav = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const all = useMutation({
    mutationFn: logoutAll,
    onSettled: async () => {
      setConfirm(false);
      await logout();
      nav('/login', { replace: true });
    },
  });
  return (
    <Page
      title="Account security"
      description="You sign in with a one-time code sent to your mobile, so there is no password to manage."
    >
      <div className="space-y-4">
        <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <h2 className="flex items-center gap-2 font-bold text-ink">
              <span className="grid size-8 place-items-center rounded-lg bg-surface-blue text-brand">
                <LogOut className="size-4" aria-hidden />
              </span>
              Sign out
            </h2>
            <p className="text-sm text-muted">End the session on this device.</p>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              void logout().then(() => nav('/login', { replace: true }));
            }}
          >
            Sign out
          </Button>
        </Card>
        <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <h2 className="flex items-center gap-2 font-bold text-ink">
              <span className="grid size-8 place-items-center rounded-lg bg-surface-green text-success">
                <ShieldCheck className="size-4" aria-hidden />
              </span>
              Sign out everywhere
            </h2>
            <p className="text-sm text-muted">
              End all sessions on every device. Use this if you lost a phone or suspect someone else
              has access.
            </p>
          </div>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            Sign out everywhere
          </Button>
        </Card>
        <ConfirmDialog
          open={confirm}
          onOpenChange={setConfirm}
          danger
          title="Sign out of all devices?"
          confirmLabel="Sign out everywhere"
          loading={all.isPending}
          onConfirm={() => all.mutate()}
          body="You will need to request a new code to sign in again."
        />
      </div>
    </Page>
  );
}
