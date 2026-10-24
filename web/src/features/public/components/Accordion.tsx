import * as A from '@radix-ui/react-accordion';
import { ChevronDown } from 'lucide-react';

export function FaqAccordion({ items }: { items: { id: string; q: string; a: string }[] }) {
  return (
    <A.Root type="single" collapsible className="divide-y divide-line rounded-2xl border border-line bg-surface">
      {items.map((i) => (
        <A.Item key={i.id} value={i.id}>
          <A.Header>
            <A.Trigger className="group flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-navy hover:bg-surface-blue/60">
              {i.q}<ChevronDown className="size-4 shrink-0 text-muted transition-transform group-data-[state=open]:rotate-180" aria-hidden />
            </A.Trigger>
          </A.Header>
          <A.Content className="px-5 pb-4 text-sm leading-relaxed"><p className="whitespace-pre-line">{i.a}</p></A.Content>
        </A.Item>
      ))}
    </A.Root>
  );
}
