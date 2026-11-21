import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { BarChart3, FilePenLine, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container } from '@/features/public/components/ui';
import { ck, getMeta } from '../api';
import { GrievanceOfficerCard } from '../shared';

export default function ComplaintsHome() {
  const meta = useQuery({ queryKey: ck.meta, queryFn: getMeta });
  const days = meta.data ? Math.round(meta.data.slaHours / 24) : null;
  return (
    <Container className="max-w-3xl py-10">
      <Seo
        title="Complaints and grievances"
        description="How to complain to Fincaploan, what happens next, and how we are doing."
        canonical="/complaints"
      />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Complaints' }]} />
      <h1 className="text-3xl font-extrabold">Complaints and grievances</h1>
      <p className="mt-3 text-muted">
        If something went wrong with Fincaploan, or with a lender or insurer you found through us,
        tell us. Every complaint gets a reference number, a due date
        {days ? ` (we aim to resolve within about ${days} days)` : ''}, and a written response.
        Complaints about a provider's own decision may also need to go to that provider; we will
        tell you.
      </p>
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="space-y-3 p-5">
          <FilePenLine className="size-6 text-brand" aria-hidden />
          <h2 className="font-bold text-ink">File a complaint</h2>
          <p className="text-sm text-muted">No account needed.</p>
          <Button asChild size="sm">
            <Link to="/complaints/new">File a complaint</Link>
          </Button>
        </Card>
        <Card className="space-y-3 p-5">
          <Search className="size-6 text-brand" aria-hidden />
          <h2 className="font-bold text-ink">Track a complaint</h2>
          <p className="text-sm text-muted">Use your reference and phone number.</p>
          <Button asChild size="sm" variant="outline">
            <Link to="/complaints/track">Track a complaint</Link>
          </Button>
        </Card>
        <Card className="space-y-3 p-5">
          <BarChart3 className="size-6 text-brand" aria-hidden />
          <h2 className="font-bold text-ink">How we are doing</h2>
          <p className="text-sm text-muted">Public figures, no personal data.</p>
          <Button asChild size="sm" variant="outline">
            <Link to="/complaints/transparency">See the numbers</Link>
          </Button>
        </Card>
      </div>
      <section className="mt-8" aria-labelledby="go-h">
        <h2 id="go-h" className="mb-2 text-xl font-bold">
          Grievance officer
        </h2>
        <p className="mb-3 text-sm text-muted">
          If you are not satisfied with our response, or a complaint is overdue, you can escalate it
          to the grievance officer
          {meta.data?.reopenDays ? ` within ${meta.data.reopenDays} days of our response` : ''}.
        </p>
        <Card className="p-5">
          {meta.isLoading ? (
            <p className="text-sm text-muted" role="status">
              Loading...
            </p>
          ) : (
            <GrievanceOfficerCard officer={meta.data?.grievanceOfficer ?? null} />
          )}
        </Card>
      </section>
    </Container>
  );
}
