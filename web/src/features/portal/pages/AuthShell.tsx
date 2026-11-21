import type { ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';
import logo from '@/assets/logos/fincaploan-logo-full.png';

export function AuthShell({
  title,
  subtitle,
  children,
  wide,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="grid min-h-screen grid-cols-1 bg-surface-alt lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <Helmet>
        <title>{`${title} · Fincaploan Partner Portal`}</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>
      <aside
        className="bg-grad-hero relative hidden min-w-0 flex-col justify-between overflow-hidden p-10 text-white lg:flex"
        aria-hidden="true"
      >
        <div className="absolute -right-24 top-1/3 size-72 rounded-full bg-white/10 blur-3xl" />
        <img
          src={logo}
          alt=""
          className="relative h-10 w-auto self-start rounded-xl bg-white px-3 py-1.5"
        />
        <div className="relative">
          <p className="font-display text-4xl font-extrabold leading-tight">
            Turn your audience into <span className="text-gold">steady earnings</span>.
          </p>
          <p className="mt-4 max-w-md text-white/80">
            Track every click, lead and commission in one place, with transparent payouts.
          </p>
          <figure className="glass-dark mt-10 max-w-md rounded-[var(--radius-card)] p-5">
            <blockquote className="text-sm leading-relaxed text-white/90">
              The dashboard makes it easy to see which campaigns convert, and payouts arrive right
              on schedule.
            </blockquote>
            <figcaption className="mt-3 flex items-center gap-3 text-xs text-white/70">
              <span className="grid size-8 place-items-center rounded-full bg-grad-brand font-bold text-white">
                P
              </span>
              Partner marketer
            </figcaption>
          </figure>
        </div>
        <ul className="relative flex gap-6 text-xs text-white/70">
          <li>Secure</li>
          <li>Transparent tracking</li>
          <li>Timely payouts</li>
        </ul>
      </aside>
      <div className="flex min-w-0 items-start justify-center px-4 py-10 lg:items-center">
        <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
          <img src={logo} alt="Fincaploan" className="mx-auto mb-6 h-12 w-auto lg:hidden" />
          <div className="rounded-[var(--radius-card)] border border-line bg-surface p-6 shadow-pop sm:p-8">
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-navy sm:text-3xl">
              {title}
            </h1>
            {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
            <div className="mt-6">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
