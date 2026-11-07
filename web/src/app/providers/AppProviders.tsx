import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { Toaster, toast } from 'sonner';
import { useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api/client';
import { AuthProvider } from '@/lib/auth/AuthProvider';
import { StepUpProvider } from './StepUpProvider';
import { ErrorBoundary } from '@/components/feedback/feedback';
import { I18nProvider } from '@/lib/i18n/I18nProvider';

export const mutationMessage = (e: unknown) => e instanceof ApiError ? e.message : 'Something went wrong. Please try again.';

export function AppProviders({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false, retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2 },
      // never auto-retry writes: financial operations are not idempotent from the browser
      mutations: { retry: false },
    },
    // Components may pass `meta: { silent: true }` and render their own error.
    mutationCache: new MutationCache({ onError: (e, _v, _c, m) => { if (!m.meta?.silent) toast.error(mutationMessage(e)); } }),
  }));
  return (
    <HelmetProvider>
      <QueryClientProvider client={qc}>
        <ErrorBoundary><I18nProvider><AuthProvider><StepUpProvider>{children}</StepUpProvider></AuthProvider></I18nProvider></ErrorBoundary>
        <Toaster richColors closeButton position="top-right" />
      </QueryClientProvider>
    </HelmetProvider>
  );
}
