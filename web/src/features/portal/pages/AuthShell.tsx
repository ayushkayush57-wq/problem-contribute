import type { ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';
import logo from '@/assets/logos/fincaploan-logo-full.png';

export function AuthShell({ title, subtitle, children, wide }: { title: string; subtitle?: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-screen items-start justify-center bg-surface-blue/40 px-4 py-10">
      <Helmet><title>{`${title} · Fincaploan Partner Portal`}</title><meta name="robots" content="noindex,nofollow" /></Helmet>
      <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
        <img src={logo} alt="Fincaploan" className="mx-auto mb-6 h-12 w-auto" />
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-6 shadow-card sm:p-8">
          <h1 className="font-display text-2xl font-extrabold text-navy">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}
