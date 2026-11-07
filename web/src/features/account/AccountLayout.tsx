import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { LogOut } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { ErrorBoundary } from '@/components/feedback/feedback';
import logo from '@/assets/logos/fincaploan-logo-full.png';

const NAV = [
  ['/account', 'Overview', true], ['/account/profile', 'Profile'], ['/account/saved', 'Saved products'], ['/account/enquiries', 'My enquiries'],
  ['/account/applications', 'Applications'], ['/account/credit', 'Credit score'], ['/account/privacy', 'Consents & privacy'], ['/account/notifications', 'Notifications'],
  ['/account/support', 'Support'], ['/account/security', 'Security'],
] as const;

export default function AccountLayout() {
  const { logout } = useAuth(); const nav = useNavigate();
  return (
    <div className="min-h-screen bg-surface-blue/40">
      <Helmet><meta name="robots" content="noindex,nofollow" /></Helmet>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <NavLink to="/" aria-label="Fincaploan home"><img src={logo} alt="Fincaploan" className="h-9 w-auto" /></NavLink>
          <Button variant="outline" size="sm" onClick={() => { void logout().then(() => nav('/login', { replace: true })); }}><LogOut className="size-4" aria-hidden />Sign out</Button>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 md:grid-cols-[14rem_1fr]">
        <nav aria-label="Account" className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
          {NAV.map(([to, label, end]) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-brand text-white' : 'text-ink hover:bg-surface'}`}>{label}</NavLink>))}
        </nav>
        <main id="account-main" className="min-w-0"><ErrorBoundary><Outlet /></ErrorBoundary></main>
      </div>
    </div>
  );
}
