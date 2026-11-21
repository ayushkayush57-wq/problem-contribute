import { GitCompareArrows, X } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import {
  clearTray,
  MAX_COMPARE,
  MIN_COMPARE,
  removeFromTray,
  useTray,
} from '@/features/public/compare';

export function CompareTray() {
  const tray = useTray();
  const { pathname } = useLocation();
  if (tray.length === 0 || pathname.startsWith('/compare')) return null;
  const can = tray.length >= MIN_COMPARE;
  return (
    <aside
      aria-label="Compare tray"
      className="pub-enter fixed inset-x-0 bottom-0 z-40 glass border-x-0 border-b-0 shadow-pop"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink">
          <GitCompareArrows className="size-4 text-brand" aria-hidden />
          Compare ({tray.length}/{MAX_COMPARE})
        </p>
        <ul className="flex min-w-0 flex-1 flex-wrap gap-2">
          {tray.map((t) => (
            <li
              key={t.slug}
              className="flex max-w-56 items-center gap-1 rounded-full border border-line bg-surface-blue py-1 pl-3 pr-1 text-xs"
            >
              <span className="truncate font-medium">{t.name}</span>
              <button
                type="button"
                onClick={() => removeFromTray(t.slug)}
                className="rounded-full p-1 hover:bg-surface"
                aria-label={`Remove ${t.name} from compare`}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
        {!can && (
          <span className="text-xs text-muted">
            Add at least {MIN_COMPARE} products from the same category.
          </span>
        )}
        <button
          type="button"
          onClick={clearTray}
          className="text-xs font-semibold text-muted hover:text-danger"
        >
          Clear
        </button>
        {can ? (
          <Link
            to={`/compare?slugs=${tray.map((t) => t.slug).join(',')}`}
            className="inline-flex h-11 items-center rounded-full bg-gradient-to-r from-accent-deep to-accent-deep px-5 text-sm font-semibold text-white"
          >
            Compare now
          </Link>
        ) : (
          <span
            aria-disabled
            className="inline-flex h-9 items-center rounded-lg bg-line px-4 text-sm font-semibold text-muted"
          >
            Compare now
          </span>
        )}
      </div>
    </aside>
  );
}
