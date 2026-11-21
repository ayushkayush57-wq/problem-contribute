import { ArrowUpRight, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Modal } from '@/components/ui/dialog';
import { Input } from '@/components/ui/primitives';
import { ApiError } from '@/lib/api/client';
import { getPrincipal, refresh } from '@/lib/auth/session';
import { getClickId } from '../attribution';
import type { PublicProduct } from '../types';
import {
  customerIntent,
  deviceId,
  getApplyConfig,
  guestIntent,
  type ApplyConfig,
  type ApplyIntentResult,
} from './api';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * "Continue to the lender / insurer". Signed-in customers are never asked for anything. A guest is asked for name and
 * email ONCE PER DEVICE, with the consent line printed as text directly above the button (no pre-ticked box).
 * The identity is registered server-side first and the browser then navigates to /go/<random token>: a plain
 * navigation carries no bearer token, and a name or email must never travel in a URL.
 * If saving fails the visitor is told once and can still continue: tracking never blocks the hand-off.
 */
export function ApplyHandoff({ product }: { product: PublicProduct }) {
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState<ApplyConfig | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [failed, setFailed] = useState<string | null>(null);

  if (!product.apply?.available) return null;
  const label = product.apply.buttonLabel ?? 'Continue';
  const clickRef = getClickId();
  const leave = (r: ApplyIntentResult) => window.location.assign(r.url);

  const start = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await refresh({ boot: true }); // resolves a remembered session, if any (no request for anonymous visitors)
      if (getPrincipal()?.type === 'CUSTOMER') {
        try {
          return leave(await customerIntent({ productSlug: product.slug, clickRef }));
        } catch (e) {
          if (!(e instanceof ApiError) || (e.status !== 401 && e.status !== 403)) throw e;
          // not actually a usable customer session: continue as a guest
        }
      }
      const c = await getApplyConfig(product.slug, deviceId());
      setCfg(c);
      if (c.needsGate) setOpen(true);
      else leave(await guestIntent({ productSlug: product.slug, deviceId: deviceId(), clickRef }));
    } catch (e) {
      setFailed(
        e instanceof ApiError ? e.message : 'We could not save your details for this hand-off.',
      );
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (name.trim().length < 2) next.name = 'Enter your full name';
    if (!EMAIL_RE.test(email.trim())) next.email = 'Enter a valid email address';
    setErrors(next);
    if (Object.keys(next).length || !cfg) return;
    setBusy(true);
    setFailed(null);
    try {
      leave(
        await guestIntent({
          productSlug: product.slug,
          deviceId: deviceId(),
          clickRef,
          gate: { name: name.trim(), email: email.trim() },
          consentVersion: cfg.consent.version,
        }),
      );
    } catch (err) {
      setOpen(false);
      setFailed(
        err instanceof ApiError ? err.message : 'We could not save your details for this hand-off.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={start}
        disabled={busy}
        className="glow-btn flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-brand to-violet px-5 font-semibold text-white shadow-card transition hover:brightness-105 active:scale-[.98] disabled:opacity-70"
      >
        {busy && !open ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <ArrowUpRight className="size-4" aria-hidden />
        )}
        {label}
      </button>
      {failed && (
        <div role="alert" className="mt-2 rounded-xl bg-surface-gold p-3 text-sm text-ink">
          <p>{failed} Your details were not saved.</p>
          <a
            className="mt-1 inline-block font-semibold text-brand underline"
            href={`/api/v1/go/direct/${product.slug}`}
          >
            Continue without saving
          </a>
        </div>
      )}
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={cfg?.buttonLabel ?? label}
        description="Tell us who you are once on this device."
      >
        <form onSubmit={submit} noValidate className="space-y-4">
          <label className="grid gap-1 text-sm font-medium text-ink">
            Full name
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              aria-invalid={!!errors.name}
            />
            {errors.name && (
              <span role="alert" className="text-sm text-danger">
                {errors.name}
              </span>
            )}
          </label>
          <label className="grid gap-1 text-sm font-medium text-ink">
            Email
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              aria-invalid={!!errors.email}
            />
            {errors.email && (
              <span role="alert" className="text-sm text-danger">
                {errors.email}
              </span>
            )}
          </label>
          {/* The exact wording the server will record. Plain text on the page, directly above the button. */}
          <p className="text-sm leading-relaxed text-ink" data-testid="apply-consent">
            {cfg?.consent.text}
          </p>
          <p className="text-xs text-muted">
            <Link className="font-semibold text-brand underline" to="/privacy-policy">
              Privacy Policy
            </Link>
            {' · '}
            <Link className="font-semibold text-brand underline" to="/privacy/withdraw">
              Withdraw consent
            </Link>
          </p>
          <button
            type="submit"
            disabled={busy}
            className="glow-btn flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-brand to-violet px-5 font-semibold text-white disabled:opacity-70"
          >
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {cfg?.buttonLabel ?? label}
          </button>
        </form>
      </Modal>
    </div>
  );
}
