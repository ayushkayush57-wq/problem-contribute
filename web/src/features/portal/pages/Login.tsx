import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '@/lib/auth/AuthProvider';
import { ApiError } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/primitives';
import { loginSchema } from '../schemas';
import { AuthShell } from './AuthShell';

type V = { email: string; password: string };
export default function Login() {
  const { portalLogin, principal, status } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [err, setErr] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<V>({ resolver: zodResolver(loginSchema) });
  const from = (loc.state as { from?: string } | null)?.from;
  const dest = from && from.startsWith('/portal') ? from : '/portal/dashboard';
  if (
    status === 'authenticated' &&
    (principal?.type === 'AFFILIATE' || principal?.type === 'INFLUENCER')
  )
    return <Navigate to={dest} replace />;
  const submit = handleSubmit(async (v) => {
    setErr(null);
    try {
      await portalLogin(v.email, v.password);
      nav(dest, { replace: true });
    } catch (e) {
      // Same message for every failure: the API deliberately does not say why.
      setErr(
        e instanceof ApiError && e.status === 429
          ? 'Too many attempts. Please wait a minute and try again.'
          : e instanceof ApiError && e.status === 0
            ? e.message
            : 'Invalid email or password.',
      );
    }
  });
  return (
    <AuthShell title="Partner sign in" subtitle="For affiliates and influencers.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        {err && (
          <p
            role="alert"
            className="rounded-xl bg-red-50 p-3 text-sm text-danger dark:bg-red-950/30"
          >
            {err}
          </p>
        )}
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          required
          error={errors.email?.message}
          {...register('email')}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" size="lg" className="glow-btn w-full" loading={isSubmitting}>
          Sign in
        </Button>
        <div className="flex justify-between text-sm">
          <Link
            className="font-semibold text-brand underline underline-offset-2"
            to="/portal/forgot-password"
          >
            Forgot password?
          </Link>
          <Link
            className="font-semibold text-brand underline underline-offset-2"
            to="/portal/register"
          >
            Become a partner
          </Link>
        </div>
      </form>
    </AuthShell>
  );
}
