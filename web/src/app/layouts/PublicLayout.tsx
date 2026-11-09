import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { captureAttribution } from '@/features/public/attribution';
import { CompareTray } from '@/components/public/CompareTray';
import { CookieBanner } from '@/components/public/CookieBanner';
import { SiteFooter } from '@/components/public/SiteFooter';
import { SiteHeader } from '@/components/public/SiteHeader';
import { ChatLauncher } from '@/features/chatbot/ChatLauncher';
import '@/features/public/public.css';

export function PublicLayout() {
  const { pathname, search } = useLocation();
  useEffect(() => { captureAttribution(search); }, [search]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [pathname]);
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <SiteHeader />
      <main id="main" className="min-h-[100svh] flex-1 pb-20" tabIndex={-1}><Outlet /></main>
      <SiteFooter />
      <CompareTray />
      <CookieBanner />
      <ChatLauncher />
    </div>
  );
}
