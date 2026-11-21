import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PageHeader, StatusBadge } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, SelectField, TextField } from '@/components/ui/primitives';
import { Can } from '@/lib/auth/guards';
import { formatDate } from '@/lib/formatting';
import { createTeam, getRules, getTeams, keys, setMember, upsertRule } from './api';
import { QueryBoundary, Section, ShortId, StaffPicker, isUuid } from './shared';
import { VERTICALS, type RoutingRule, type Team } from './types';

function MemberForm({ team, onClose }: { team: Team; onClose: () => void }) {
  const qc = useQueryClient();
  const [userId, setUserId] = useState('');
  const [active, setActive] = useState(true);
  const [max, setMax] = useState('');
  const m = useMutation({
    mutationFn: () =>
      setMember(team.id, userId, { active, maxOpenLeads: max ? Number(max) : undefined }),
    onSuccess: () => {
      toast.success('Member saved');
      void qc.invalidateQueries({ queryKey: keys.teams });
      onClose();
    },
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (isUuid(userId)) m.mutate();
      }}
    >
      <StaffPicker value={userId} onChange={setUserId} label="Staff member" />
      <TextField
        label="Max open leads"
        type="number"
        min={1}
        max={1000}
        value={max}
        onChange={(e) => setMax(e.target.value)}
        hint="Optional (1 to 1000). Leave empty to keep the current value; it cannot be cleared."
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        Active in this team (untick to remove from rotation)
      </label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={m.isPending} disabled={!isUuid(userId)}>
          Save
        </Button>
      </div>
    </form>
  );
}

const numOrUndef = (s: string) => (s.trim() === '' ? undefined : Number(s));
function RuleForm({
  rule,
  teams,
  onClose,
}: {
  rule?: RoutingRule;
  teams: Team[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const c = (rule?.conditions ?? {}) as Record<string, unknown>;
  const [f, setF] = useState({
    name: rule?.name ?? '',
    priority: String(rule?.priority ?? 100),
    active: rule?.active ?? true,
    teamId: rule?.teamId ?? teams[0]?.id ?? '',
    categoryKey: String(c.categoryKey ?? ''),
    vertical: String(c.vertical ?? ''),
    city: String(c.city ?? ''),
    source: String(c.source ?? ''),
    minAmountMinor: c.minAmountMinor != null ? String(c.minAmountMinor) : '',
    maxAmountMinor: c.maxAmountMinor != null ? String(c.maxAmountMinor) : '',
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const m = useMutation({
    mutationFn: () => {
      const conditions: Record<string, unknown> = {};
      if (f.categoryKey) conditions.categoryKey = f.categoryKey;
      if (f.vertical) conditions.vertical = f.vertical;
      if (f.city) conditions.city = f.city;
      if (f.source) conditions.source = f.source;
      const mn = numOrUndef(f.minAmountMinor),
        mx = numOrUndef(f.maxAmountMinor);
      if (mn !== undefined) conditions.minAmountMinor = mn;
      if (mx !== undefined) conditions.maxAmountMinor = mx;
      return upsertRule({
        id: rule?.id,
        name: f.name.trim(),
        priority: Number(f.priority),
        active: f.active,
        teamId: f.teamId,
        conditions,
      });
    },
    onSuccess: () => {
      toast.success('Rule saved');
      void qc.invalidateQueries({ queryKey: keys.rules });
      void qc.invalidateQueries({ queryKey: keys.teams });
      onClose();
    },
  });
  const bad =
    f.name.trim().length < 2 ||
    !(Number(f.priority) >= 1 && Number(f.priority) <= 10000) ||
    !f.teamId;
  return (
    <form
      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) m.mutate();
      }}
    >
      <TextField
        label="Name"
        required
        minLength={2}
        maxLength={100}
        value={f.name}
        onChange={up('name')}
      />
      <TextField
        label="Priority"
        required
        type="number"
        min={1}
        max={10000}
        value={f.priority}
        onChange={up('priority')}
        hint="Lower runs first."
      />
      <SelectField
        label="Team"
        required
        value={f.teamId}
        onChange={up('teamId')}
        options={teams.map((t) => ({ value: t.id, label: t.name }))}
      />
      <SelectField
        label="Vertical (optional)"
        value={f.vertical}
        onChange={up('vertical')}
        placeholder="Any"
        options={VERTICALS.map((v) => ({ value: v, label: v }))}
      />
      <TextField
        label="Category key (optional)"
        value={f.categoryKey}
        onChange={up('categoryKey')}
      />
      <TextField label="City (optional)" value={f.city} onChange={up('city')} />
      <TextField label="Source (optional)" value={f.source} onChange={up('source')} />
      <span />
      <TextField
        label="Min amount (paise)"
        type="number"
        min={0}
        value={f.minAmountMinor}
        onChange={up('minAmountMinor')}
        hint="Leads without an amount never match min/max."
      />
      <TextField
        label="Max amount (paise)"
        type="number"
        min={0}
        value={f.maxAmountMinor}
        onChange={up('maxAmountMinor')}
      />
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input
          type="checkbox"
          className="size-4"
          checked={f.active}
          onChange={(e) => setF({ ...f, active: e.target.checked })}
        />
        Rule active (rules cannot be deleted; deactivate instead)
      </label>
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={m.isPending} disabled={bad}>
          Save rule
        </Button>
      </div>
    </form>
  );
}

export default function TeamsPage() {
  const qc = useQueryClient();
  const teams = useQuery({ queryKey: keys.teams, queryFn: getTeams });
  const rules = useQuery({ queryKey: keys.rules, queryFn: getRules });
  const [name, setName] = useState('');
  const [memberFor, setMemberFor] = useState<Team | null>(null);
  const [ruleEdit, setRuleEdit] = useState<{ rule?: RoutingRule } | null>(null);
  const add = useMutation({
    mutationFn: () => createTeam(name.trim()),
    onSuccess: () => {
      toast.success('Team created');
      setName('');
      void qc.invalidateQueries({ queryKey: keys.teams });
    },
  });
  return (
    <>
      <PageHeader
        title="Teams & routing"
        description="Rules are evaluated by priority; the first active rule whose team is active picks the least-loaded eligible member. Teams cannot be renamed or deleted, and members only deactivated."
      />
      <div className="space-y-6">
        <Section
          title="Teams"
          actions={
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim().length >= 2) add.mutate();
              }}
            >
              <TextField
                label="New team name"
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                wrapperClassName="w-48"
              />
              <Button
                size="sm"
                type="submit"
                loading={add.isPending}
                disabled={name.trim().length < 2}
              >
                Create
              </Button>
            </form>
          }
        >
          <QueryBoundary q={teams}>
            {(ts) =>
              ts.length === 0 ? (
                <p className="text-sm text-muted">No teams yet.</p>
              ) : (
                <div className="space-y-4">
                  {ts.map((t) => (
                    <div key={t.id} className="rounded-xl border border-line p-4">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-semibold">
                          {t.name}{' '}
                          {t.active ? (
                            <Badge tone="success">Active</Badge>
                          ) : (
                            <Badge>Inactive</Badge>
                          )}
                        </h3>
                        <Can perm="teams:manage">
                          <Button size="sm" variant="outline" onClick={() => setMemberFor(t)}>
                            Add / update member
                          </Button>
                        </Can>
                      </div>
                      {t.members.length === 0 ? (
                        <p className="text-sm text-muted">No members.</p>
                      ) : (
                        <table className="w-full text-sm">
                          <caption className="sr-only">Members of {t.name}</caption>
                          <thead className="bg-surface-alt text-left text-xs uppercase tracking-wide text-muted">
                            <tr>
                              <th scope="col" className="py-1">
                                Staff
                              </th>
                              <th scope="col">Status</th>
                              <th scope="col">Max open</th>
                              <th scope="col">Last assigned</th>
                            </tr>
                          </thead>
                          <tbody>
                            {t.members.map((m) => (
                              <tr key={m.userId} className="border-t border-line">
                                <td className="py-1.5">
                                  <ShortId id={m.userId} />
                                </td>
                                <td>
                                  {m.active ? (
                                    <Badge tone="success">Active</Badge>
                                  ) : (
                                    <Badge>Inactive</Badge>
                                  )}
                                </td>
                                <td>{m.maxOpenLeads}</td>
                                <td>{formatDate(m.lastAssignedAt, true)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  ))}
                </div>
              )
            }
          </QueryBoundary>
        </Section>
        <Section
          title="Routing rules"
          actions={
            <Can perm="teams:manage">
              <Button size="sm" onClick={() => setRuleEdit({})} disabled={!teams.data?.length}>
                New rule
              </Button>
            </Can>
          }
        >
          <QueryBoundary q={rules}>
            {(rs) =>
              rs.length === 0 ? (
                <p className="text-sm text-muted">
                  No routing rules. Unmatched leads stay unassigned.
                </p>
              ) : (
                <ul className="space-y-2">
                  {rs.map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm"
                    >
                      <div>
                        <p className="font-semibold">
                          #{r.priority} {r.name}{' '}
                          <StatusBadge status={r.active ? 'ACTIVE' : 'PAUSED'} />
                        </p>
                        <p className="text-xs text-muted">
                          Team:{' '}
                          {teams.data?.find((t) => t.id === r.teamId)?.name ?? r.teamId.slice(0, 8)}{' '}
                          ·{' '}
                          {Object.keys(r.conditions).length
                            ? Object.entries(r.conditions)
                                .map(([k, v]) => `${k}=${String(v)}`)
                                .join(', ')
                            : 'matches every lead'}
                        </p>
                      </div>
                      <Can perm="teams:manage">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setRuleEdit({ rule: r })}
                        >
                          Edit
                        </Button>
                      </Can>
                    </li>
                  ))}
                </ul>
              )
            }
          </QueryBoundary>
        </Section>
      </div>
      <Modal
        open={!!memberFor}
        onOpenChange={(o) => !o && setMemberFor(null)}
        title={`Member of ${memberFor?.name ?? ''}`}
      >
        {memberFor && <MemberForm team={memberFor} onClose={() => setMemberFor(null)} />}
      </Modal>
      <Modal
        open={!!ruleEdit}
        onOpenChange={(o) => !o && setRuleEdit(null)}
        side
        title={ruleEdit?.rule ? 'Edit routing rule' : 'New routing rule'}
      >
        {ruleEdit && (
          <RuleForm
            rule={ruleEdit.rule}
            teams={teams.data ?? []}
            onClose={() => setRuleEdit(null)}
          />
        )}
      </Modal>
    </>
  );
}
