import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, FileText, LifeBuoy, MessageSquare } from 'lucide-react';
import { Card, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { acc, getMe, getMyApplications, getMyLeads, getSaved, listTickets } from '../api';
import { isClosed } from '../logic';
import { Page } from './common';

function Tile({ to, icon, label, value, loading, error }: { to: string; icon: React.ReactNode; label: string; value: string | number | undefined; loading: boolean; error: boolean }) {
  return (
    <Link to={to} className="block rounded-[var(--radius-card)]">
      <Card className="h-full p-5 transition-shadow hover:shadow-pop">
        <div className="text-brand" aria-hidden>{icon}</div>
        <p className="mt-3 text-sm text-muted">{label}</p>
        {loading ? <Skeleton className="mt-1 h-7 w-12" /> : <p className="text-2xl font-extrabold text-navy">{error ? 'Unavailable' : value}</p>}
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
  const active = apps.data?.filter((a) => !isClosed(a.status)).length;
  const actionNeeded = apps.data?.reduce((n, a) => n + a.openRequests.length + a.documents.filter((d) => d.status === 'REQUESTED' || d.status === 'REJECTED' || d.status === 'INFECTED').length, 0);
  return (
    <Page title={me.data?.fullName ? `Welcome, ${me.data.fullName}` : 'Welcome'} description="A summary of your activity with Fincaploan.">
      {me.isError && <ErrorState compact error={me.error} onRetry={() => me.refetch()} />}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile to="/account/applications" icon={<FileText />} label="Active applications" value={active} loading={apps.isLoading} error={apps.isError} />
        <Tile to="/account/enquiries" icon={<MessageSquare />} label="Enquiries" value={leads.data?.length} loading={leads.isLoading} error={leads.isError} />
        <Tile to="/account/saved" icon={<Bookmark />} label="Saved products" value={saved.data?.length} loading={saved.isLoading} error={saved.isError} />
        <Tile to="/account/support" icon={<LifeBuoy />} label="Support tickets" value={tickets.data?.filter((t) => t.status !== 'CLOSED' && t.status !== 'RESOLVED').length} loading={tickets.isLoading} error={tickets.isError} />
      </div>
      {!!actionNeeded && <Card className="mt-5 border-amber-300 p-4 text-sm" role="status"><span className="font-semibold text-warning">Action needed:</span> you have {actionNeeded} document or information request{actionNeeded > 1 ? 's' : ''} waiting. <Link className="font-semibold text-brand hover:underline" to="/account/applications">Review applications</Link></Card>}
      <Card className="mt-5 flex flex-wrap items-center justify-between gap-3 p-5 text-sm">
        <div><p className="font-bold text-navy">Free credit score</p><p className="text-muted">Soft enquiry, no impact on your score. See your report, a what-if simulator and an improvement plan.</p></div>
        <Link className="font-semibold text-brand hover:underline" to="/account/credit">Check my credit score</Link>
      </Card>
      <Card className="mt-5 p-5 text-sm text-ink">
        <p>Looking for something new? <Link className="font-semibold text-brand hover:underline" to="/loans">Browse loans</Link> or try a <Link className="font-semibold text-brand hover:underline" to="/calculators">calculator</Link>.</p>
        <p className="mt-2 text-xs text-muted">Enquiries submitted through our website forms are not linked to your login, so they may not appear in “My enquiries”.</p>
      </Card>
    </Page>
  );
}
