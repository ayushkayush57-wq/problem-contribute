import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui/primitives';
import { fetchSla, qk } from '../api';
import { PHeader, QView, Stat, hrs, pct } from '../ui';

export default function Sla() {
  const q = useQuery({ queryKey: qk.sla, queryFn: fetchSla });
  const d = q.data;
  return (
    <>
      <PHeader
        title="Service levels"
        description="The response times agreed for leads sent to you. Timers start when a lead is delivered to you."
      />
      <QView q={q}>
        {d && (
          <div className="space-y-6">
            {d.policy ? (
              <section aria-label="Agreed policy" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="First response within" value={hrs(d.policy.firstResponseHours)} />
                <Stat label="Decision within" value={hrs(d.policy.decisionHours)} />
                <Stat label="Daily lead cap" value={d.policy.dailyLeadCap ?? '—'} />
                <Stat label="Monthly lead cap" value={d.policy.monthlyLeadCap ?? '—'} />
              </section>
            ) : (
              <Card className="p-5 text-sm text-muted">
                No SLA policy has been set up for your account yet. Contact your Fincaploan account
                manager.
              </Card>
            )}
            <section aria-label="Last 30 days" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Breaches (30 days)" value={d.last30Days.breaches} />
              <Stat label="Avg first response" value={hrs(d.last30Days.avgFirstResponseHours)} />
              <Stat label="Avg decision TAT" value={hrs(d.last30Days.avgDecisionTatHours)} />
              <Stat label="Acceptance rate" value={pct(d.last30Days.acceptanceRatePct)} />
            </section>
            <p className="text-sm text-muted">
              Leads that breached a timer are flagged in the lead inbox (filter: SLA).
            </p>
          </div>
        )}
      </QView>
    </>
  );
}
