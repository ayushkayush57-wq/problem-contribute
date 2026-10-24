import { GitCompareArrows, Check } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { addToTray, MAX_COMPARE, removeFromTray, useTray } from '../compare';
import type { PublicProduct } from '../types';

export function CompareButton({ product, className }: { product: Pick<PublicProduct, 'slug' | 'name' | 'category' | 'provider'>; className?: string }) {
  const tray = useTray();
  const on = tray.some((t) => t.slug === product.slug);
  const click = () => {
    if (on) { removeFromTray(product.slug); return; }
    const err = addToTray({ slug: product.slug, name: product.name, category: product.category.key, provider: product.provider.name });
    if (err === 'CATEGORY') toast.error('You can only compare products from the same category. Clear the compare tray to start another.');
    if (err === 'FULL') toast.error(`You can compare up to ${MAX_COMPARE} products.`);
  };
  return (
    <button type="button" onClick={click} aria-pressed={on}
      className={cn('inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-semibold text-navy transition hover:bg-surface-blue', on && 'border-accent-deep bg-surface-green text-accent-deep', className)}>
      {on ? <Check className="size-4" aria-hidden /> : <GitCompareArrows className="size-4" aria-hidden />}{on ? 'Added to compare' : 'Compare'}
    </button>
  );
}
