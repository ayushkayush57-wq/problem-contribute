import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorState } from '@/components/feedback/feedback';
import { EmptyState, Skeleton } from '@/components/ui/primitives';
import { getFaqs, pk } from '../api';
import { FaqAccordion } from '../components/Accordion';
import { Seo } from '../components/Seo';
import { Breadcrumbs, Container } from '../components/ui';

export default function FaqsPage() {
  const [cat, setCat] = useState('');
  const all = useQuery({ queryKey: pk.faqs(), queryFn: () => getFaqs() });
  const cats = Array.from(
    new Set((all.data ?? []).map((f) => f.category).filter((c): c is string => !!c)),
  );
  const shown = (all.data ?? []).filter((f) => !cat || f.category === cat);
  return (
    <div className="bg-surface-alt/50">
      <Container className="max-w-3xl py-10 pb-20">
        <Seo
          title="Frequently asked questions"
          description="Answers to common questions about finding and comparing loans and insurance."
          canonical="/faqs"
          jsonLd={
            shown.length
              ? [
                  {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: shown.map((f) => ({
                      '@type': 'Question',
                      name: f.question,
                      acceptedAnswer: { '@type': 'Answer', text: f.answer },
                    })),
                  },
                ]
              : undefined
          }
        />
        <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'FAQs' }]} />
        <h1 className="text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">
          Frequently asked questions
        </h1>
        {cats.length > 0 && (
          <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Filter by category">
            {['', ...cats].map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={cat === c}
                onClick={() => setCat(c)}
                className={`min-h-11 rounded-full border px-5 text-sm font-semibold transition active:scale-[.97] ${cat === c ? 'glow-btn border-brand bg-brand text-white' : 'border-line bg-surface hover:bg-surface-blue'}`}
              >
                {c || 'All'}
              </button>
            ))}
          </div>
        )}
        <div className="mt-8">
          {all.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : all.isError ? (
            <ErrorState error={all.error} onRetry={() => void all.refetch()} />
          ) : shown.length === 0 ? (
            <EmptyState title="No FAQs have been published yet" body="Please check back soon." />
          ) : (
            <FaqAccordion
              items={shown.map((f, i) => ({ id: String(i), q: f.question, a: f.answer }))}
            />
          )}
        </div>
      </Container>
    </div>
  );
}
