import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, FileText, LifeBuoy, MessageSquare } from 'lucide-react';
import { Card, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { acc, getMe, getMyApplications, getMyLeads, getSaved, listTickets } from '../api';
import { isClosed } from '../logic';
import { cx, getTasks } from '../api-cx';
import { Page } from './common';

function Tile({
  to,
  icon,
  label,
  value,
  loading,
  error,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
  value: string | number | undefined;
  loading: boolean;
  error: boolean;
}) {
  return (
    <Link to={to} className="group block min-w-0 rounded-[var(--radius-card)]">
      <Card className="h-full p-5 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:shadow-pop motion-reduce:transition-none motion-reduce:group-hover:translate-y-0">
        <div
          className="grid size-10 place-items-center rounded-xl bg-surface-blue text-brand [&_svg]:size-5"
          aria-hidden
        >
          {icon}
        </div>
        <p className="mt-3 text-sm text-muted">{label}</p>
        {loading ? (
          <Skeleton className="mt-1 h-7 w-12" />
        ) : (
          <p className="font-display text-3xl font-extrabold text-ink">
            {error ? 'Unavailable' : value}
          </p>
        )}
      </Card>
    </Link>
  );
}

export default function Overview() {
  const me = useQuery({ queryKey: acc.me, queryFn: getMe });
  const apps = useQuery({ queryKey: acc.apps, queryFn: getMyApplications });
  const leads = useQuery({ queryKey: acc.leads, queryFn: getMyLeads });
  const saved = useQuery({ queryKey: acc.saved, queryFn: getSaved });
  const tickets = useQuery({ queryKey: acc.tickets, queryFn: listTickets });
  const tasks = useQuery({ queryKey: cx.tasks, queryFn: getTasks });
  const active = apps.data?.filter((a) => !isClosed(a.status)).length;
  const actionNeeded = apps.data?.reduce(
    (n, a) =>
      n +
      a.openRequests.length +
      a.documents.filter(
        (d) => d.status === 'REQUESTED' || d.status === 'REJECTED' || d.status === 'INFECTED',
      ).length,
    0,
  );
  return (
    <Page
      title={me.data?.fullName ? `Welcome, ${me.data.fullName}` : 'Welcome'}
      description="A summary of your activity with Fincaploan."
    >
      <div
        aria-hidden
        className="pointer-events-none -mt-2 mb-6 h-1.5 w-24 rounded-full bg-grad-brand"
      />
      {me.isError && <ErrorState compact error={me.error} onRetry={() => me.refetch()} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0">
        <Tile
          to="/account/applications"
          icon={<FileText />}
          label="Active applications"
          value={active}
          loading={apps.isLoading}
          error={apps.isError}
        />
        <Tile
          to="/account/enquiries"
          icon={<MessageSquare />}
          label="Enquiries"
          value={leads.data?.length}
          loading={leads.isLoading}
          error={leads.isError}
        />
        <Tile
          to="/account/saved"
          icon={<Bookmark />}
          label="Saved products"
          value={saved.data?.length}
          loading={saved.isLoading}
          error={saved.isError}
        />
        <Tile
          to="/account/support"
          icon={<LifeBuoy />}
          label="Support tickets"
          value={
            tickets.data?.filter((t) => t.status !== 'CLOSED' && t.status !== 'RESOLVED').length
          }
          loading={tickets.isLoading}
          error={tickets.isError}
        />
      </div>
      <section aria-labelledby="tasks-h" className="mt-5">
        <h2 id="tasks-h" className="mb-2 text-base font-bold text-ink">
          Your to-do list
        </h2>
        {tasks.isLoading ? (
          <Skeleton className="h-16 rounded-xl" />
        ) : tasks.isError ? (
          <ErrorState compact error={tasks.error} onRetry={() => tasks.refetch()} />
        ) : tasks.data?.length ? (
          <Card className="divide-y divide-line overflow-hidden border-gold p-0">
            <ul>
              {tasks.data.map((t, i) => (
                <li key={`${t.link}-${i}`}>
                  <Link
                    to={t.link}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-surface-blue"
                  >
                    <span>
                      <span className="font-semibold text-ink">{t.title}</span>
                      {t.detail && <span className="block text-xs text-muted">{t.detail}</span>}
                    </span>
                    <span className="text-xs font-semibold text-brand">Open</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : (
          <Card className="p-4 text-sm text-muted">
            {actionNeeded === 0 || actionNeeded === undefined
              ? 'Nothing needs your attention right now.'
              : 'Open your applications to see what is needed.'}
          </Card>
        )}
      </section>
      <Card className="mt-5 flex flex-wrap items-center justify-between gap-3 border-brand/30 bg-surface-blue p-5 text-sm">
        <div>
          <p className="font-bold text-ink">Free credit score</p>
          <p className="text-muted">
            Soft enquiry, no impact on your score. See your report, a what-if simulator and an
            improvement plan.
          </p>
        </div>
        <Link
          className="inline-flex min-h-11 items-center rounded-full bg-grad-brand px-5 font-semibold text-white glow-btn hover:underline"
          to="/account/credit"
        >
          Check my credit score
        </Link>
      </Card>
      <Card className="mt-5 p-5 text-sm text-ink">
        <p>
          Looking for something new?{' '}
          <Link className="font-semibold text-brand hover:underline" to="/loans">
            Browse loans
          </Link>{' '}
          or try a{' '}
          <Link className="font-semibold text-brand hover:underline" to="/calculators">
            calculator
          </Link>
          .
        </p>
        <p className="mt-2 text-xs text-muted">
          Enquiries submitted through our website forms are not linked to your login, so they may
          not appear in “My enquiries”.
        </p>
      </Card>
    </Page>
  );
}
