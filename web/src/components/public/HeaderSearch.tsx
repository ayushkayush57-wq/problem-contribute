import { useQuery } from '@tanstack/react-query';
import { Clock, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listProducts } from '@/features/public/api';
import { addRecent, clearRecent, getRecent } from '@/features/public/recentSearches';
import { CategoryArt } from '@/features/public/components/ProviderLogo';

function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export function HeaderSearch({ onDone, className }: { onDone?: () => void; className?: string }) {
  const nav = useNavigate();
  const [v, setV] = useState('');
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const term = useDebounced(v.trim(), 250);
  const sugg = useQuery({
    queryKey: ['public', 'suggest', term],
    queryFn: () => listProducts({ q: term, pageSize: 5 }),
    enabled: term.length >= 2,
    staleTime: 60_000,
  });

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const go = (q: string) => {
    const t = q.trim();
    if (!t) return;
    addRecent(t);
    setOpen(false);
    setV('');
    onDone?.();
    nav(`/search?q=${encodeURIComponent(t)}`);
  };
  const items = sugg.data?.items ?? [];
  return (
    <div ref={box} className={`relative ${className ?? ''}`}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go(v);
        }}
      >
        <label htmlFor={`${listId}-in`} className="sr-only">
          Search products
        </label>
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <input
          id={`${listId}-in`}
          value={v}
          onChange={(e) => {
            setV(e.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            setRecent(getRecent());
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
          }}
          placeholder="Search products"
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          className="h-11 w-full rounded-full border border-line bg-surface-blue/70 pl-10 pr-4 text-sm text-ink outline-none transition placeholder:text-muted hover:border-brand/40 focus:border-brand focus:bg-surface focus:ring-4 focus:ring-brand/15"
        />
      </form>
      {open && (term.length >= 2 || recent.length > 0) && (
        <div
          id={listId}
          className="absolute left-0 right-0 top-[52px] z-50 overflow-hidden rounded-2xl border border-line bg-surface shadow-pop md:min-w-80"
        >
          {term.length >= 2 ? (
            sugg.isLoading ? (
              <p className="p-3 text-sm text-muted">Searching...</p>
            ) : sugg.isError ? (
              <p className="p-3 text-sm text-danger">Search is unavailable right now.</p>
            ) : items.length === 0 ? (
              <p className="p-3 text-sm text-muted">No products match "{term}".</p>
            ) : (
              <ul>
                {items.map((p) => (
                  <li key={p.slug}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-blue"
                      onClick={() => {
                        addRecent(term);
                        setOpen(false);
                        setV('');
                        onDone?.();
                        nav(`/products/${p.slug}`);
                      }}
                    >
                      <CategoryArt
                        categoryKey={p.category.key}
                        vertical={p.category.vertical}
                        className="size-10 shrink-0 rounded-lg"
                        imgClassName="p-1"
                      />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-semibold text-ink">{p.name}</span>
                        <span className="truncate text-xs text-muted">
                          {p.provider.name} · {p.category.name}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
                <li>
                  <button
                    type="button"
                    className="w-full border-t border-line px-3 py-2 text-left text-sm font-semibold text-brand hover:bg-surface-blue"
                    onClick={() => go(term)}
                  >
                    See all results for "{term}"
                  </button>
                </li>
              </ul>
            )
          ) : (
            <div>
              <div className="flex items-center justify-between px-3 pt-2 text-xs text-muted">
                <span>Recent searches</span>
                <button
                  type="button"
                  className="hover:text-brand"
                  onClick={() => {
                    clearRecent();
                    setRecent([]);
                  }}
                >
                  Clear
                </button>
              </div>
              <ul>
                {recent.map((r) => (
                  <li key={r}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-blue"
                      onClick={() => go(r)}
                    >
                      <Clock className="size-3.5 text-muted" aria-hidden />
                      {r}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
