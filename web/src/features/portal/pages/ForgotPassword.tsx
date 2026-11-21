import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/primitives';
import { forgotSchema } from '../schemas';
import { requestReset } from '../api';
import { AuthShell } from './AuthShell';

export default function ForgotPassword() {
  const [sent, setSent] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ email: string }>({ resolver: zodResolver(forgotSchema) });
  const m = useMutation({
    mutationFn: (v: { email: string }) => requestReset(v.email),
    onSuccess: () => setSent(true),
  });
  return (
    <AuthShell
      title="Reset your password"
      subtitle="We will email a reset link if an account exists for that address."
    >
      {sent ? (
        <div className="space-y-4" role="status">
          <p className="text-sm text-ink">
            If an account exists for that address, a reset link has been sent. The link is valid for
            30 minutes.
          </p>
          <Link className="text-sm text-brand hover:underline" to="/portal/login">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit((v) => m.mutate(v))} className="space-y-4" noValidate>
          <TextField
            label="Email"
            type="email"
            autoComplete="email"
            required
            error={errors.email?.message}
            {...register('email')}
          />
          <Button type="submit" className="w-full" loading={m.isPending}>
            Send reset link
          </Button>
          <Link className="block text-center text-sm text-brand hover:underline" to="/portal/login">
            Back to sign in
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
