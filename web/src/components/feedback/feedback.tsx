import { AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ApiError } from '@/lib/api/client';
import { Button } from '@/components/ui/button';

export const PageSpinner = () => (
  <div className="flex min-h-[40vh] items-center justify-center" role="status" aria-label="Loading">
    <Loader2 className="size-8 animate-spin text-brand" />
  </div>
);

export function ErrorState({
  error,
  onRetry,
  compact,
}: {
  error: unknown;
  onRetry?: () => void;
  compact?: boolean;
}) {
  const e = error instanceof ApiError ? error : null;
  const msg = e
    ? e.status === 403
      ? 'You do not have permission to view this.'
      : e.status === 429
        ? 'Too many requests. Please wait a moment and try again.'
        : e.status >= 500
          ? 'Something went wrong on our side. Please try again.'
          : e.message
    : 'Something went wrong. Please try again.';
  return (
    <div
      role="alert"
      className={`flex flex-col items-center gap-3 rounded-3xl border border-line bg-surface text-center shadow-card ${compact ? 'p-5' : 'p-10'}`}
    >
      <span
        className="grid size-12 place-items-center rounded-full bg-danger/10"
        aria-hidden="true"
      >
        <AlertTriangle className="size-6 text-danger" aria-hidden />
      </span>
      <p className="max-w-md whitespace-pre-line text-sm text-ink">{msg}</p>
      {e?.correlationId && <p className="text-xs text-muted">Reference: {e.correlationId}</p>}
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RotateCcw className="size-4" />
          Try again
        </Button>
      )}
    </div>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { err: unknown }> {
  state = { err: null as unknown };
  static getDerivedStateFromError(err: unknown) {
    return { err };
  }
  componentDidCatch(e: Error, i: ErrorInfo) {
    console.error('render error', e.message, i.componentStack?.split('\n')[1]);
  }
  render() {
    return this.state.err ? (
      <div className="p-6">
        <ErrorState error={this.state.err} onRetry={() => this.setState({ err: null })} />
      </div>
    ) : (
      this.props.children
    );
  }
}
