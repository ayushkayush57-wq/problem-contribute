import { page, post } from '@/lib/api/client';

export { fetchMe, qk } from './api';

export interface PartnerReview {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  author: string;
  product: { slug: string; name: string } | null;
  helpfulCount: number;
  createdAt: string;
  reply: { body: string; status: 'PENDING' | 'PUBLISHED' } | null;
}
export interface PartnerQuestion {
  id: string;
  body: string;
  product: { slug: string; name: string };
  createdAt: string;
  answered: boolean;
  answers: {
    id: string;
    body: string;
    by: 'PARTNER' | 'STAFF';
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
  }[];
}

export const fetchPartnerReviews = (pg: number) =>
  page<PartnerReview>('/partner/reviews', { page: pg, pageSize: 20 });
export const replyToReview = (id: string, body: string) =>
  post<{ id: string; status: 'PENDING' }>(`/partner/reviews/${encodeURIComponent(id)}/reply`, {
    body,
  });
export const fetchPartnerQuestions = (pg: number) =>
  page<PartnerQuestion>('/partner/questions', { page: pg, pageSize: 20 });
export const answerQuestion = (id: string, body: string) =>
  post<{ id: string; status: string }>(`/partner/questions/${encodeURIComponent(id)}/answers`, {
    body,
  });
