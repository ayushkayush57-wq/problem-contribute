import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ApiError, get } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { BadgeCheck, Lock, ShieldCheck, Smartphone } from 'lucide-react';
import { TextField } from '@/components/ui/primitives';
import { normalizeIndianMobile } from './lead/schema';
import '@/features/public/pages/product-list.css';
import '@/features/public/pages/home-mock.css';

const RESEND_COOLDOWN = 30;

export function otpRequestMessage(e: unknown): { text: string; cooldown?: number } {
  if (!(e instanceof ApiError)) return { text: 'Network error. Check your connection and try again.' };
  if (e.status === 503 || e.status === 502) return { text: 'We could not send the code right now. Please try again in a minute.' };
  if (e.status === 429) {
    const m = e.message.toLowerCase();
    if (m.includes('wait before')) return { text: 'A code was sent a moment ago. Please wait before requesting another.', cooldown: RESEND_COOLDOWN };
    if (m.includes('too many codes')) return { text: 'You have requested too many codes. Please try again in about an hour.' };
    return { text: 'Too many attempts from your network. Please wait a minute and try again.' };
  }
  if (e.status === 400) return { text: /email/i.test(e.message) ? e.message : 'Enter a valid 10-digit Indian mobile number.' };
  return { text: e.message };
}

export default function CustomerLogin() {
  const { status, principal, customerOtpRequest, customerOtpVerify } = useAuth();
  const nav = useNavigate(); const loc = useLocation();
  const from = (loc.state as { from?: string } | null)?.from;
  const [phase, setPhase] = useState<'phone' | 'code'>('phone');
  // email channel only: 'main' = mobile + email (sign in / sign up), 'email' = email alone (forgot mobile / sign in with email)
  const [mode, setMode] = useState<'main' | 'email'>('main');
  const opts = useQuery({ queryKey: ['customer-auth-options'], queryFn: () => get<{ channel: 'sms' | 'email' }>('/customer/auth/options'), staleTime: 300_000, retry: 1 });
  const emailChannel = opts.data?.channel === 'email';
  const [email, setEmail] = useState(''); const [sentTo, setSentTo] = useState('');
  const [phone, setPhone] = useState(''); const [code, setCode] = useState(''); const [name, setName] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0); const [expiresIn, setExpiresIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0 && expiresIn <= 0) return;
    const t = setInterval(() => { setResendIn((s) => Math.max(0, s - 1)); setExpiresIn((s) => Math.max(0, s - 1)); }, 1000);
    return () => clearInterval(t);
  }, [resendIn > 0, expiresIn > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  if (status === 'authenticated' && principal?.type === 'CUSTOMER') return <Navigate to={from ?? '/account'} replace />;

  const normalized = normalizeIndianMobile(phone.trim());
  const emailOnly = emailChannel && mode === 'email';
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
  const identity = () => (emailOnly ? { email: email.trim() } : emailChannel ? { phone: phone.trim(), email: email.trim() } : { phone: phone.trim() });
  const request = async () => {
    if (!emailOnly && !normalized) { setErr('Enter a valid 10-digit Indian mobile number.'); return; }
    if (emailChannel && !emailOk) { setErr('Enter a valid email address.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await customerOtpRequest(identity());
      setSentTo(r.sentTo ?? phone.trim());
      setPhase('code'); setCode(''); setResendIn(RESEND_COOLDOWN); setExpiresIn(r.expiresInSeconds);
    } catch (e) { const m = otpRequestMessage(e); setErr(m.text); if (m.cooldown) { setResendIn(m.cooldown); } } finally { setBusy(false); }
  };
  const verify = async () => {
    if (!/^\d{6}$/.test(code)) { setErr('Enter the 6-digit code.'); return; }
    if (name.trim() && (name.trim().length < 2 || name.trim().length > 100)) { setErr('Name must be 2 to 100 characters.'); return; }
    setBusy(true); setErr('');
    try { await customerOtpVerify(identity(), code, name.trim() || undefined); nav(from ?? '/account', { replace: true }); }
    catch (e) {
      setErr(!(e instanceof ApiError) ? 'Network error. Check your connection and try again.'
        : e.status === 401 ? (e.message.includes('unavailable') ? 'This account is unavailable. Contact support.' : 'Invalid or expired code. Check the code or request a new one.')
        : e.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : e.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="lg-page pl-light flex min-h-[calc(100svh-70px)] items-center">
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:py-12">
    <div className="grid grid-cols-1 overflow-hidden rounded-[28px] bg-white shadow-[0_24px_60px_rgb(10_22_51/.14)] ring-1 ring-[#e6ecf6] lg:grid-cols-2 [&>*]:min-w-0">
      <Helmet><title>Sign in · Fincaploan</title><meta name="robots" content="noindex,nofollow" /></Helmet>
      <aside aria-hidden="true" className="lg-panel relative isolate hidden min-h-[560px] flex-col overflow-hidden p-10 pb-0 text-white lg:flex">
        <span className="ex-grid absolute inset-0 -z-10" />
        <span className="absolute -right-24 -top-24 -z-10 size-[22rem] rounded-full border border-white/10" />
        <span className="absolute -bottom-24 left-1/4 -z-10 size-72 rounded-full bg-[#5fd3ff] opacity-30 blur-3xl" />
        <span className="inline-flex w-fit items-center gap-2 rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-bold uppercase tracking-[.16em] text-[#8fd8ff] ring-1 ring-white/15"><Smartphone className="size-4" />Secure sign in</span>
        <p className="mt-6 font-display text-[2.1rem] font-extrabold leading-tight text-white">Your loans, offers and credit, in one secure place.</p>
        <ul className="mt-6 space-y-3 text-sm text-white/90">
          <li className="flex items-center gap-3"><ShieldCheck className="size-5 text-[#5fd3ff]" />Passwordless one-time code sign in</li>
          <li className="flex items-center gap-3"><Lock className="size-5 text-[#5fd3ff]" />Bank-grade encryption of your data</li>
          <li className="flex items-center gap-3"><BadgeCheck className="size-5 text-[#5fd3ff]" />Never shared without your consent</li>
        </ul>
        <img src="/explore-img/banner-man.png" alt="" className="mx-auto mt-auto h-[230px] w-auto object-contain pt-6 drop-shadow-[0_18px_30px_rgb(2_8_30/.35)]" />
      </aside>
      <section className="flex flex-col justify-center bg-white p-6 sm:p-10">
        <h1 className="font-display text-3xl font-extrabold !text-[#0a1633] sm:text-4xl">{emailOnly ? 'Sign in with email' : emailChannel ? 'Sign in or sign up' : 'Sign in'}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-[#4a5675]">
          {emailOnly
            ? 'Enter the email on your account and we will email you a one-time code.'
            : emailChannel
              ? 'Enter your mobile number and email. We will email you a one-time code. New here? The same step creates your account.'
              : 'We will text a one-time code to your mobile number. No password needed.'}{' '}
          We never ask for your card number or PAN.
        </p>
        {phase === 'phone' ? (
          <form className="mt-6 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void request(); }}>
            {!emailOnly && <TextField label="Mobile number" type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} hint="Indian mobile number, with or without +91" />}
            {emailChannel && <TextField label="Email address" type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} hint={emailOnly ? undefined : 'Your code is sent here. Already registered? It goes to the email on your account.'} />}
            {err && <p role="alert" className="text-sm text-danger">{err}</p>}
            <Button type="submit" size="lg" className="w-full rounded-full !bg-[#1f5bff] hover:!bg-[#1a4fe0]" loading={busy} disabled={resendIn > 0 && !!err}>{resendIn > 0 && err ? `Wait ${resendIn}s` : 'Send code'}</Button>
            {emailChannel && (
              <button type="button" className="w-full text-center text-sm font-semibold text-[#1f5bff] hover:underline" onClick={() => { setMode(emailOnly ? 'main' : 'email'); setErr(''); }}>
                {emailOnly ? 'Sign in or sign up with your mobile number' : 'Forgot your mobile number? Sign in with email'}
              </button>
            )}
          </form>
        ) : (
          <form className="mt-6 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void verify(); }}>
            <p className="text-sm" role="status">{emailOnly ? 'If an account uses this email, a code was sent to' : 'Code sent to'} <span className="font-semibold">{sentTo}</span>. {expiresIn > 0 ? `Expires in ${Math.floor(expiresIn / 60)}:${String(expiresIn % 60).padStart(2, '0')}.` : 'It has expired; request a new one.'}</p>
            <TextField label="6-digit code" className="h-14 text-center font-display text-2xl font-bold tracking-[0.5em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            <TextField label="Your name (optional, for new accounts)" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            {err && <p role="alert" className="text-sm text-danger">{err}</p>}
            <Button type="submit" size="lg" className="w-full rounded-full !bg-[#1f5bff] hover:!bg-[#1a4fe0]" loading={busy}>Verify and sign in</Button>
            <div className="flex items-center justify-between text-sm">
              <button type="button" className="font-semibold text-brand underline underline-offset-2" onClick={() => { setPhase('phone'); setErr(''); }}>{emailChannel ? 'Change details' : 'Change number'}</button>
              <button type="button" className="text-brand hover:underline disabled:text-muted disabled:no-underline" disabled={resendIn > 0 || busy} onClick={() => void request()}>{resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}</button>
            </div>
          </form>)}
        <p className="mt-8 border-t border-[#e6ecf6] pt-5 text-xs leading-relaxed text-[#6b7694]">
          By signing in you agree to our <a href="/terms" className="font-semibold text-[#1f5bff] hover:underline">Terms</a> and <a href="/privacy-policy" className="font-semibold text-[#1f5bff] hover:underline">Privacy Policy</a>.
        </p>
      </section>
    </div>
    </div>
    </div>
  );
}
