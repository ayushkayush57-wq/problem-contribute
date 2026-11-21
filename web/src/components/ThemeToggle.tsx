import { Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { current, setTheme, subscribe } from '@/lib/theme';
import { cn } from '@/lib/utils';

/** One button that flips between light and dark. The label says what pressing it will do. */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, current, () => 'light' as const);
  const dark = theme === 'dark';
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={cn(
        'grid size-11 place-items-center rounded-full text-ink transition-colors hover:bg-surface-blue focus-visible:outline-2',
        className,
      )}
    >
      {dark ? <Sun className="size-5" aria-hidden /> : <Moon className="size-5" aria-hidden />}
    </button>
  );
}
