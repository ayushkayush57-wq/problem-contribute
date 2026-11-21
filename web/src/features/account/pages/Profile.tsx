import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { acc, getMe, updateMe } from '../api';
import { ListSkeleton, Page } from './common';

const opt = (min: number, max: number, msg: string) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || (v.length >= min && v.length <= max), msg);
export const profileSchema = z.object({
  fullName: opt(2, 100, 'Name must be 2 to 100 characters'),
  city: opt(2, 80, 'City must be 2 to 80 characters'),
  email: z
    .string()
    .trim()
    .refine(
      (v) => v === '' || (v.length <= 254 && z.email().safeParse(v).success),
      'Enter a valid email address',
    ),
});
type V = z.infer<typeof profileSchema>;

export default function Profile() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: acc.me, queryFn: getMe });
  const form = useForm<V>({
    resolver: zodResolver(profileSchema),
    defaultValues: { fullName: '', city: '', email: '' },
  });
  useEffect(() => {
    if (q.data)
      form.reset({
        fullName: q.data.fullName ?? '',
        city: q.data.city ?? '',
        email: q.data.email ?? '',
      });
  }, [q.data, form]);
  const save = useMutation({
    mutationFn: (v: V) =>
      updateMe(
        Object.fromEntries(
          Object.entries(v).filter(
            ([k, x]) => x !== '' && x !== ((q.data?.[k as keyof V] as string | null) ?? ''),
          ),
        ),
      ),
    onSuccess: () => {
      toast.success('Profile updated');
      void qc.invalidateQueries({ queryKey: acc.me });
    },
  });
  return (
    <Page title="Profile" description="Keep your contact details up to date.">
      {q.isLoading ? (
        <ListSkeleton rows={2} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <Card className="max-w-xl p-5 sm:p-6">
          <form
            noValidate
            className="space-y-4"
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            <TextField
              label="Mobile number"
              value={q.data?.phone ?? ''}
              readOnly
              disabled
              hint="Your mobile number is your login and cannot be changed here."
            />
            <TextField
              label="Full name"
              autoComplete="name"
              error={form.formState.errors.fullName?.message}
              {...form.register('fullName')}
            />
            <TextField
              label="Email"
              type="email"
              autoComplete="email"
              error={form.formState.errors.email?.message}
              {...form.register('email')}
            />
            <TextField
              label="City"
              autoComplete="address-level2"
              error={form.formState.errors.city?.message}
              {...form.register('city')}
            />
            <p className="text-xs text-muted">
              Fields can be changed but not cleared. To have data removed, make a request under
              Consents &amp; privacy.
            </p>
            <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
              Save changes
            </Button>
          </form>
        </Card>
      )}
    </Page>
  );
}
