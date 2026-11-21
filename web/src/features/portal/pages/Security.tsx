import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, TextField } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/admin/kit';
import { changePasswordSchema } from '../schemas';
import { changePassword, logoutAll } from '../api';
import { PortalHeader } from '../ui';

type V = { currentPassword: string; newPassword: string; confirm: string };
export default function Security() {
  const { logout } = useAuth();
  const nav = useNavigate();
  const [confirmAll, setConfirmAll] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<V>({ resolver: zodResolver(changePasswordSchema) });
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (v: V) => changePassword(v.currentPassword, v.newPassword),
    onSuccess: () => {
      toast.success('Password changed. Your other sessions were signed out.');
      reset();
    },
  });
  const all = useMutation({
    mutationFn: logoutAll,
    onSuccess: async () => {
      try {
        await logout();
      } catch {
        /* session already revoked */
      }
      nav('/portal/login', { replace: true });
    },
  });
  const wrong = m.error instanceof ApiError && m.error.status === 401;
  return (
    <>
      <PortalHeader title="Account security" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5 sm:p-6">
          <h2 className="font-display text-lg font-bold text-navy">Change password</h2>
          <form className="mt-4 space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
            <TextField
              label="Current password"
              type="password"
              autoComplete="current-password"
              required
              error={
                errors.currentPassword?.message ??
                (wrong ? 'Current password is incorrect' : undefined)
              }
              {...register('currentPassword')}
            />
            <TextField
              label="New password"
              type="password"
              autoComplete="new-password"
              required
              hint="12-128 characters with upper case, lower case and a digit."
              error={errors.newPassword?.message}
              {...register('newPassword')}
            />
            <TextField
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              required
              error={errors.confirm?.message}
              {...register('confirm')}
            />
            {m.isError && !wrong && (
              <p role="alert" className="text-sm text-danger">
                {m.error.message}
              </p>
            )}
            <Button type="submit" loading={m.isPending}>
              Change password
            </Button>
          </form>
        </Card>
        <Card className="p-5 sm:p-6">
          <h2 className="font-display text-lg font-bold text-navy">Sign out everywhere</h2>
          <p className="mt-1 text-sm text-ink">
            Ends every session on every device, including this one. Use this if you think someone
            else has access.
          </p>
          <Button className="mt-4" variant="danger" onClick={() => setConfirmAll(true)}>
            Sign out of all devices
          </Button>
        </Card>
      </div>
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title="Sign out of all devices?"
        danger
        confirmLabel="Sign out everywhere"
        loading={all.isPending}
        onConfirm={() => all.mutate()}
        body="You will need to sign in again on every device."
      />
    </>
  );
}
