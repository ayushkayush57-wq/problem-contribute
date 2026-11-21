import { useMemo } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { PageSpinner, ErrorState } from '@/components/feedback/feedback';
import { PageHeader } from '@/components/admin/kit';
import { K, createCampaign, getCampaign, updateCampaign } from './api';
import { Notice, useAction } from './ui';
import {
  campaignSchema,
  campaignToBody,
  campaignToForm,
  crossFieldErrors,
  emptyCampaignForm,
  type CampaignFormValues,
} from './lib/campaignForm';
import { CONVERSION_TYPES } from './types';
import { titleCase } from '@/lib/formatting';

export default function CampaignForm() {
  const { id } = useParams();
  const edit = !!id;
  const q = useQuery({
    queryKey: [...K.campaigns, id],
    queryFn: () => getCampaign(id!),
    enabled: edit,
  });
  if (edit && q.isLoading) return <PageSpinner />;
  if (edit && (q.error || !q.data))
    return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (q.data && q.data.status !== 'DRAFT')
    return (
      <>
        <PageHeader
          title="Edit campaign"
          breadcrumbs={[
            { label: 'Campaigns', to: '/admin/campaigns' },
            { label: q.data.name, to: `/admin/campaigns/${q.data.id}` },
          ]}
        />
        <Notice tone="warning" title="Only DRAFT campaigns can be edited">
          This campaign is {titleCase(q.data.status)}. The API offers no way to edit its fields now;
          use pause, or send it back to draft while it is pending approval.{' '}
          <Link className="font-semibold underline" to={`/admin/campaigns/${q.data.id}`}>
            Back to campaign
          </Link>
        </Notice>
      </>
    );
  return <Inner id={id} initial={q.data ? campaignToForm(q.data) : emptyCampaignForm()} />;
}

function Inner({ id, initial }: { id?: string; initial: CampaignFormValues }) {
  const nav = useNavigate();
  const mode = id ? 'edit' : 'create';
  const form = useForm<CampaignFormValues>({
    resolver: zodResolver(campaignSchema),
    defaultValues: initial,
  });
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = form;
  const m = useAction(
    (v: CampaignFormValues) =>
      id
        ? updateCampaign(id, campaignToBody(v, 'edit'))
        : createCampaign(campaignToBody(v, 'create')),
    [K.campaigns],
    id ? 'Campaign saved' : 'Campaign created as draft',
    (c) => nav(`/admin/campaigns/${(c as { id: string }).id}`),
  );
  const cross = useMemo(() => (v: CampaignFormValues) => crossFieldErrors(v, mode), [mode]);
  const submit = handleSubmit((v) => {
    const e = cross(v);
    const keys = Object.keys(e) as (keyof CampaignFormValues)[];
    if (keys.length) {
      keys.forEach((k) => setError(k, { message: e[k] }));
      return;
    }
    m.mutate(v);
  });
  const err = (k: keyof CampaignFormValues) => errors[k]?.message as string | undefined;
  return (
    <>
      <PageHeader
        title={id ? 'Edit campaign' : 'New campaign'}
        breadcrumbs={[
          { label: 'Campaigns', to: '/admin/campaigns' },
          { label: id ? 'Edit' : 'New' },
        ]}
        description="Campaigns are created as drafts. Products, landing pages and compliance notes are needed before submitting for approval."
      />
      <form onSubmit={submit} noValidate className="space-y-5">
        <Card className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
          <TextField
            label="Code"
            required
            disabled={mode === 'edit'}
            hint="Immutable. Uppercase letters, digits, - and _."
            {...register('code')}
            error={err('code')}
          />
          <TextField label="Name" required {...register('name')} error={err('name')} />
          <TextField
            label="Starts at"
            type="datetime-local"
            required
            {...register('startsAt')}
            error={err('startsAt')}
          />
          <TextField
            label="Ends at"
            type="datetime-local"
            required
            {...register('endsAt')}
            error={err('endsAt')}
          />
          <TextAreaField
            wrapperClassName="sm:col-span-2"
            label="Description"
            {...register('description')}
            error={err('description')}
          />
          <TextField label="Geo (comma separated)" hint="e.g. IN, IN-MH" {...register('geo')} />
          <TextField
            label="Audience"
            disabled={mode === 'edit'}
            hint={mode === 'edit' ? 'Cannot be changed after creation.' : undefined}
            {...register('audience')}
            error={err('audience')}
          />
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" {...register('requiresContentApproval')} className="size-4" />
            Publishers need approved content before they can generate links
          </label>
        </Card>
        <Card className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
          <h2 className="font-bold sm:col-span-2">Attribution and caps</h2>
          <SelectField
            label="Attribution model"
            {...register('attributionModel')}
            options={[
              { value: 'LAST_TOUCH', label: 'Last touch' },
              { value: 'FIRST_TOUCH', label: 'First touch' },
            ]}
          />
          <TextField
            label="Attribution window (days)"
            inputMode="numeric"
            hint="1 to 365"
            {...register('attributionWindowDays')}
            error={err('attributionWindowDays')}
          />
          <SelectField
            label="Qualifying event"
            hint="Only VALID conversions of this type generate commissions."
            {...register('qualifyingEvent')}
            options={CONVERSION_TYPES.map((t) => ({ value: t, label: titleCase(t) }))}
          />
          <TextField
            label="Budget (₹)"
            inputMode="decimal"
            hint="Entered in rupees, stored in paise."
            {...register('budget')}
            error={err('budget')}
          />
          <TextField
            label="Max conversions"
            inputMode="numeric"
            {...register('maxConversions')}
            error={err('maxConversions')}
          />
          <TextField
            label="Daily conversion cap"
            inputMode="numeric"
            {...register('dailyConversionCap')}
            error={err('dailyConversionCap')}
          />
        </Card>
        <Card className="space-y-4 p-5">
          <TextAreaField
            label="Promo terms"
            {...register('promoTerms')}
            error={err('promoTerms')}
          />
          <TextAreaField
            label="Compliance notes"
            hint="Required before submitting for approval."
            {...register('complianceNotes')}
            error={err('complianceNotes')}
          />
        </Card>
        {mode === 'edit' && (
          <Notice>
            Optional fields cannot be cleared through the API; blank fields are left unchanged.
          </Notice>
        )}
        <div className="flex gap-2">
          <Button type="submit" loading={m.isPending}>
            {id ? 'Save changes' : 'Create draft'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => nav(-1)}>
            Cancel
          </Button>
        </div>
      </form>
    </>
  );
}
