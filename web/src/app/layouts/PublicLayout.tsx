import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { captureAttribution } from '@/features/public/attribution';
import { CompareTray } from '@/components/public/CompareTray';
import { CookieBanner } from '@/components/public/CookieBanner';
import { SiteFooter } from '@/components/public/SiteFooter';
import { SiteHeader } from '@/components/public/SiteHeader';
import { ChatLauncher } from '@/features/chatbot/ChatLauncher';
import { featureFor } from '@/features/public/features';
import { pinLight } from '@/lib/theme';
import { get } from '@/lib/api/client';
import { track } from '@/lib/analytics';
import '@/features/public/public.css';

/** Build-time notice for preview deployments (VITE_DEMO_NOTICE); empty in a real launch, so nothing renders. */
const DEMO_NOTICE = import.meta.env.VITE_DEMO_NOTICE?.trim();

/** Pages designed light-only: they keep a white page background even in OS dark mode. */
const LIGHT_PAGES =
  /^\/($|(explore|loans|insurance|products|category|contact|calculators|login)(\/|$))/;

export function PublicLayout() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    captureAttribution(search);
  }, [search]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  // Light-only pages ignore the device's dark mode; leaving them restores the visitor's theme.
  const lightOnly = LIGHT_PAGES.test(pathname);
  useLayoutEffect(() => {
    pinLight(lightOnly);
    return () => pinLight(false);
  }, [lightOnly]);
  // Admin can switch a feature off; a failed lookup never hides anything (the default is "on").
  const flags = useQuery({
    queryKey: ['config', 'features'],
    queryFn: () => get<{ disabled: string[] }>('/config/features'),
    staleTime: 60_000,
    retry: 0,
  });
  const feature = featureFor(pathname);
  const off = !!feature && !!flags.data?.disabled.includes(feature.key);
  // One event per visit to a feature page, from the same table that decides the gate (consent-gated inside track()).
  useEffect(() => {
    if (feature?.event && !off) track(feature.event, { feature: feature.key });
  }, [feature?.event, feature?.key, off, pathname]);
  return (
    <div className={`flex min-h-screen flex-col ${lightOnly ? 'bg-[#fff]' : 'bg-surface'}`}>
      {DEMO_NOTICE && (
        <div
          role="note"
          className="bg-[#fff4d6] px-4 py-2 text-center text-xs font-medium text-[#5c3d00] sm:text-sm"
        >
          {DEMO_NOTICE}
        </div>
      )}
      <SiteHeader />
      <main id="main" className="min-h-[100svh] flex-1 pb-20" tabIndex={-1}>
        {off ? (
          <div className="mx-auto max-w-xl px-4 py-24 text-center" role="status">
            <h1 className="font-display text-3xl font-extrabold">
              {feature!.label} is not available right now
            </h1>
            <p className="mt-3 text-muted">
              We have switched this off for the moment. You can still browse products and request a
              callback.
            </p>
          </div>
        ) : (
          <Outlet />
        )}
      </main>
      <SiteFooter />
      <CompareTray />
      <CookieBanner />
      <ChatLauncher />
    </div>
  );
}
