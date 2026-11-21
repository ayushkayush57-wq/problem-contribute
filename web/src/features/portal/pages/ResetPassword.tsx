import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/primitives';
import { resetSchema } from '../schemas';
import { confirmReset } from '../api';
import { AuthShell } from './AuthShell';

type V = { newPassword: string; confirm: string };
export default function ResetPassword() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const nav = useNavigate();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<V>({ resolver: zodResolver(resetSchema) });
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (v: V) => confirmReset(token, v.newPassword),
    onSuccess: () => {
      toast.success('Password updated. Sign in with your new password.');
      nav('/portal/login', { replace: true });
    },
  });
  if (token.length < 20)
    return (
      <AuthShell title="Invalid reset link">
        <p className="text-sm">
          This link is missing its token.{' '}
          <Link
            className="font-semibold text-brand underline underline-offset-2"
            to="/portal/forgot-password"
          >
            Request a new one
          </Link>
          .
        </p>
      </AuthShell>
    );
  return (
    <AuthShell title="Choose a new password" subtitle="All your sessions will be signed out.">
      <form onSubmit={handleSubmit((v) => m.mutate(v))} className="space-y-4" noValidate>
        {m.isError && (
          <p
            role="alert"
            className="rounded-xl bg-red-50 p-3 text-sm text-danger dark:bg-red-950/30"
          >
            {m.error.message}{' '}
            <Link className="underline" to="/portal/forgot-password">
              Request a new link
            </Link>
          </p>
        )}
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
        <Button type="submit" className="w-full" loading={m.isPending}>
          Update password
        </Button>
      </form>
    </AuthShell>
  );
}
