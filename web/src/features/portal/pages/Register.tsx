import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MailCheck, Plus, Trash2 } from 'lucide-react';
import { ApiError } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { TextAreaField, TextField } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { buildRegisterBody, registerSchema, type RegisterValues } from '../schemas';
import { fetchTerms, registerPublisher } from '../api';
import { AuthShell } from './AuthShell';

export default function Register() {
  const terms = useQuery({ queryKey: ['portal', 'terms'], queryFn: fetchTerms });
  const [done, setDone] = useState<{ publicId: string } | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      type: 'AFFILIATE',
      email: '',
      password: '',
      displayName: '',
      legalName: '',
      phone: '',
      orgType: '',
      website: '',
      contentCategory: '',
      trafficSources: '',
      promoMethods: '',
      socialProfiles: [],
      acceptTerms: false,
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'socialProfiles' });
  const type = useWatch({ control, name: 'type' });
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (v: RegisterValues) => registerPublisher(buildRegisterBody(v, terms.data!.version)),
    onSuccess: (r) => setDone({ publicId: r.publicId }),
    onError: (e) =>
      setFormErr(
        e instanceof ApiError && e.status === 409
          ? 'We could not register with these details. If you already have an account, try signing in or resetting your password.'
          : e instanceof Error
            ? e.message
            : 'Registration failed',
      ),
  });

  if (done) {
    return (
      <AuthShell title="Application received">
        <div className="space-y-4 text-sm text-ink" role="status">
          <MailCheck className="size-8 text-accent-deep" aria-hidden />
          <p>
            Thanks. Your partner ID is <strong>{done.publicId}</strong>.
          </p>
          <p>
            Your account is in <strong>verification pending</strong>. There is no email-verification
            step, and you can sign in now, but you cannot generate tracking links or request payouts
            until our team has verified and approved your details and activated your account. That
            can take some time and we may contact you.
          </p>
          <Button asChild className="w-full">
            <Link to="/portal/login">Go to sign in</Link>
          </Button>
        </div>
      </AuthShell>
    );
  }
  return (
    <AuthShell
      title="Become a partner"
      subtitle="Earn commission by referring customers to our financial products."
      wide
    >
      <form
        onSubmit={handleSubmit((v) => {
          setFormErr(null);
          m.mutate(v);
        })}
        className="space-y-5"
        noValidate
      >
        {formErr && (
          <p
            role="alert"
            className="rounded-xl bg-red-50 p-3 text-sm text-danger dark:bg-red-950/30"
          >
            {formErr}
          </p>
        )}
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-navy">I am an</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup">
            {(['AFFILIATE', 'INFLUENCER'] as const).map((t) => (
              <label
                key={t}
                className={cn(
                  'flex cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand',
                  type === t ? 'border-brand bg-surface-blue text-brand-deep' : 'border-line',
                )}
              >
                <input
                  type="radio"
                  className="sr-only"
                  name="type"
                  value={t}
                  checked={type === t}
                  onChange={() => setValue('type', t, { shouldValidate: true })}
                />
                {t === 'AFFILIATE' ? 'Affiliate' : 'Influencer'}
                {type === t && <span className="sr-only"> (selected)</span>}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label="Display name"
            required
            autoComplete="nickname"
            error={errors.displayName?.message}
            {...register('displayName')}
          />
          <TextField
            label="Legal name"
            autoComplete="name"
            error={errors.legalName?.message}
            {...register('legalName')}
          />
          <TextField
            label="Email"
            type="email"
            required
            autoComplete="email"
            error={errors.email?.message}
            {...register('email')}
          />
          <TextField
            label="Phone"
            type="tel"
            required
            autoComplete="tel"
            error={errors.phone?.message}
            {...register('phone')}
          />
          <TextField
            label="Password"
            type="password"
            required
            autoComplete="new-password"
            hint="12-128 characters with upper case, lower case and a digit."
            error={errors.password?.message}
            wrapperClassName="sm:col-span-2"
            {...register('password')}
          />
          <TextField
            label="Organisation type"
            error={errors.orgType?.message}
            {...register('orgType')}
          />
          <TextField
            label="Website"
            type="url"
            placeholder="https://"
            error={errors.website?.message}
            {...register('website')}
          />
          <TextField
            label="Content category"
            error={errors.contentCategory?.message}
            {...register('contentCategory')}
          />
          <TextField
            label="Traffic sources"
            hint="Comma separated, up to 10."
            error={errors.trafficSources?.message}
            {...register('trafficSources')}
          />
          <TextAreaField
            label="Promotion methods"
            hint="Comma separated, up to 10."
            rows={2}
            wrapperClassName="sm:col-span-2"
            error={errors.promoMethods?.message}
            {...register('promoMethods')}
          />
        </div>
        <section aria-labelledby="social-h" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 id="social-h" className="text-sm font-semibold text-navy">
              Social profiles
              {type === 'INFLUENCER' && <span className="text-danger"> * at least one</span>}
            </h2>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={fields.length >= 10}
              onClick={() => append({ platform: '', url: '', followers: '' })}
            >
              <Plus className="size-4" />
              Add profile
            </Button>
          </div>
          {fields.map((f, i) => (
            <div
              key={f.id}
              className="grid grid-cols-1 gap-3 rounded-xl border border-line p-3 sm:grid-cols-[1fr_2fr_1fr_auto] sm:items-start"
            >
              <TextField
                label="Platform"
                error={errors.socialProfiles?.[i]?.platform?.message}
                {...register(`socialProfiles.${i}.platform`)}
              />
              <TextField
                label="Profile URL (https)"
                type="url"
                error={errors.socialProfiles?.[i]?.url?.message}
                {...register(`socialProfiles.${i}.url`)}
              />
              <TextField
                label="Followers"
                inputMode="numeric"
                error={errors.socialProfiles?.[i]?.followers?.message}
                {...register(`socialProfiles.${i}.followers`)}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="sm:mt-6"
                aria-label={`Remove profile ${i + 1}`}
                onClick={() => remove(i)}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}
          {errors.socialProfiles?.message && (
            <p role="alert" className="text-xs text-danger">
              {errors.socialProfiles.message}
            </p>
          )}
          {errors.socialProfiles?.root?.message && (
            <p role="alert" className="text-xs text-danger">
              {errors.socialProfiles.root.message}
            </p>
          )}
        </section>
        <div className="space-y-1">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 size-4" {...register('acceptTerms')} />
            <span>
              I accept the publisher terms{terms.data ? ` (version ${terms.data.version})` : ''}.
              {terms.data?.note && (
                <span className="block text-xs text-muted">{terms.data.note}</span>
              )}
            </span>
          </label>
          {errors.acceptTerms?.message && (
            <p role="alert" className="text-xs text-danger">
              {errors.acceptTerms.message}
            </p>
          )}
          {terms.isError && (
            <p role="alert" className="text-xs text-danger">
              Could not load the current terms version. Reload to try again.
            </p>
          )}
        </div>
        <Button type="submit" className="w-full" loading={m.isPending} disabled={!terms.data}>
          Submit application
        </Button>
        <p className="text-center text-sm">
          Already a partner?{' '}
          <Link
            className="font-semibold text-brand underline underline-offset-2"
            to="/portal/login"
          >
            Sign in
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
