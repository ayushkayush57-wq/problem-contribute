import * as A from '@radix-ui/react-accordion';
import { ChevronDown } from 'lucide-react';

export function FaqAccordion({ items }: { items: { id: string; q: string; a: string }[] }) {
  return (
    <A.Root
      type="single"
      collapsible
      className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-surface shadow-card"
    >
      {items.map((i) => (
        <A.Item key={i.id} value={i.id} className="min-w-0">
          <A.Header>
            <A.Trigger className="group flex w-full items-center justify-between gap-4 min-h-14 px-5 py-4 text-left text-sm font-semibold text-navy transition-colors hover:bg-surface-blue/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand data-[state=open]:bg-surface-alt sm:px-6 sm:text-base">
              {i.q}
              <span
                className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-alt text-brand transition-transform group-data-[state=open]:rotate-180"
                aria-hidden="true"
              >
                <ChevronDown className="size-4" aria-hidden />
              </span>
            </A.Trigger>
          </A.Header>
          <A.Content className="px-5 pb-5 text-sm leading-relaxed text-muted sm:px-6 sm:text-base">
            <p className="whitespace-pre-line">{i.a}</p>
          </A.Content>
        </A.Item>
      ))}
    </A.Root>
  );
}
