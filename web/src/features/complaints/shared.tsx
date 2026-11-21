import { Badge } from '@/components/ui/primitives';
import { formatDate, titleCase } from '@/lib/formatting';
import type { GrievanceOfficer, TimelineEntry } from './api';

const TONE: Record<string, 'info' | 'success' | 'warning' | 'danger' | 'neutral'> = {
  OPEN: 'info',
  ACKNOWLEDGED: 'info',
  IN_PROGRESS: 'info',
  ESCALATED: 'warning',
  RESOLVED: 'success',
  REJECTED: 'neutral',
  CLOSED: 'neutral',
};
/** Status is always shown as text, never by colour alone. */
export const STATUS_LABEL: Record<string, string> = {
  OPEN: 'Received',
  ACKNOWLEDGED: 'Acknowledged',
  IN_PROGRESS: 'Under investigation',
  ESCALATED: 'Escalated',
  RESOLVED: 'Resolved',
  REJECTED: 'Answered, not upheld',
  CLOSED: 'Closed',
};
export const ComplaintStatusBadge = ({ status }: { status: string }) => (
  <Badge tone={TONE[status] ?? 'neutral'}>{STATUS_LABEL[status] ?? titleCase(status)}</Badge>
);

export function ComplaintTimeline({ entries }: { entries: TimelineEntry[] }) {
  if (!entries.length) return <p className="text-sm text-muted">No updates yet.</p>;
  return (
    <ol className="relative space-y-4 border-l-2 border-line pl-6" aria-label="Complaint history">
      {entries.map((t, i) => (
        <li key={t.id} className="relative">
          <span
            aria-hidden
            className={`absolute -left-[1.95rem] top-1 size-3 rounded-full ${i === entries.length - 1 ? 'bg-brand ring-4 ring-brand/20' : 'bg-accent'}`}
          />
          <p className="text-sm font-semibold text-ink">
            {t.title}
            {i === entries.length - 1 && <span className="sr-only"> (latest)</span>}
          </p>
          <p className="text-xs text-muted">
            <time dateTime={t.at}>{formatDate(t.at, true)}</time>
          </p>
          {t.note && <p className="mt-1 whitespace-pre-line text-sm">{t.note}</p>}
        </li>
      ))}
    </ol>
  );
}

export function GrievanceOfficerCard({ officer }: { officer: GrievanceOfficer | null }) {
  if (!officer)
    return (
      <p className="text-sm text-muted">
        A grievance officer has not been published yet. Please use the complaint form and we will
        route your complaint to the right person.
      </p>
    );
  return (
    <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
      {officer.name && (
        <div>
          <dt className="text-xs text-muted">Name</dt>
          <dd className="font-medium">{officer.name}</dd>
        </div>
      )}
      {officer.email && (
        <div>
          <dt className="text-xs text-muted">E-mail</dt>
          <dd>
            <a className="text-brand hover:underline" href={`mailto:${officer.email}`}>
              {officer.email}
            </a>
          </dd>
        </div>
      )}
      {officer.phone && (
        <div>
          <dt className="text-xs text-muted">Phone</dt>
          <dd>{officer.phone}</dd>
        </div>
      )}
      {officer.address && (
        <div className="sm:col-span-2">
          <dt className="text-xs text-muted">Address</dt>
          <dd>{officer.address}</dd>
        </div>
      )}
    </dl>
  );
}
