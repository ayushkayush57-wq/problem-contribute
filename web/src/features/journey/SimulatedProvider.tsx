import { useNavigate, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { FlaskConical, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/primitives';

const TITLES: Record<string, string> = {
  digilocker: 'DigiLocker (simulated)',
  'video-kyc': 'Video KYC session (placeholder)',
  'account-aggregator': 'Account Aggregator consent (simulated)',
  esign: 'e-Sign (simulated)',
  mandate: 'e-Mandate authorisation (simulated)',
};

/** Same-origin path of the return URL, or null. Prevents this page being used as an open redirect. */
export function safeReturn(raw: string | null, origin: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw, origin);
    return u.origin === origin && u.pathname.startsWith('/account/') ? `${u.pathname}${u.search}` : null;
  } catch { return null; }
}

/** DEV/TEST ONLY stand-in for a vendor page. A real provider redirects the browser here's equivalent itself. */
export default function SimulatedProvider() {
  const [sp] = useSearchParams(); const nav = useNavigate();
  const kind = sp.get('kind') ?? ''; const ref = sp.get('ref') ?? '';
  const back = safeReturn(sp.get('return'), window.location.origin);
  const go = (approve: boolean) => {
    if (!back) return;
    const u = new URL(back, window.location.origin);
    if (kind === 'digilocker') u.searchParams.set('code', approve ? 'sim-approve' : 'sim-decline');
    u.searchParams.set('hint', approve ? 'approve' : 'decline');
    nav(`${u.pathname}${u.search}`, { replace: true });
  };
  if (!TITLES[kind] || !ref.startsWith('sim_') || !back)
    return <Card className="p-6" role="alert"><h1 className="text-xl font-bold">Simulated provider page</h1><p className="mt-2 text-sm text-muted">This link is not valid.</p></Card>;
  return (
    <section aria-labelledby="sp-h" className="mx-auto max-w-lg space-y-4">
      <Helmet><title>Simulated provider · My Fincaploan</title><meta name="robots" content="noindex,nofollow" /></Helmet>
      <Card className="space-y-4 border-amber-300 p-6">
        <Badge tone="warning"><FlaskConical className="size-3.5" aria-hidden />Simulated data</Badge>
        <h1 id="sp-h" className="text-xl font-bold">{TITLES[kind]}</h1>
        <p className="text-sm text-muted">This page stands in for a real verification provider in development. Nothing here is real, no document or bank is contacted, and no real identity data is shown.</p>
        {kind === 'video-kyc' && (
          <div className="grid h-40 place-items-center rounded-xl bg-navy/90 text-white" role="img" aria-label="Placeholder for the live video session">
            <div className="text-center"><Video className="mx-auto size-8" aria-hidden /><p className="mt-1 text-sm">Video session placeholder</p></div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => go(true)}>{kind === 'video-kyc' ? 'Finish session successfully' : kind === 'esign' ? 'Sign document' : kind === 'mandate' ? 'Authorise mandate' : 'Approve'}</Button>
          <Button variant="outline" onClick={() => go(false)}>Decline</Button>
        </div>
      </Card>
    </section>
  );
}
