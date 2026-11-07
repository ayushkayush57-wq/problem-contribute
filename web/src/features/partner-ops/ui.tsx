import { useQuery } from '@tanstack/react-query';
import { FilterSelect } from '@/components/admin/kit';
import { fetchPartners, qk } from './api';

/** Server-backed partner picker (approved partners only). */
export function PartnerSelect({ value, onChange, label = 'Partner', all = 'All partners' }: { value: string; onChange: (v: string) => void; label?: string; all?: string }) {
  const q = useQuery({ queryKey: qk.partners, queryFn: fetchPartners });
  return <FilterSelect label={label} value={value} all={all} onChange={onChange} options={(q.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />;
}
