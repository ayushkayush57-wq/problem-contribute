import { del, get, http, post, put } from '@/lib/api/client';
import type { AccountTask, ApplicationTracker, ChannelPrefs, EligibleReview, InboxItem, MyApplicationSummary, MyCallback, MyReferral, MyReview, PushConfig } from './types-cx';

export const cx = {
  apps: ['account', 'apps'] as const, app: (id: string) => ['account', 'apps', id] as const, tasks: ['account', 'tasks'] as const,
  inbox: ['account', 'inbox'] as const, unread: ['account', 'unread'] as const, channels: ['account', 'channels'] as const, push: ['account', 'push'] as const,
  reviews: ['account', 'reviews'] as const, reviewable: ['account', 'reviewable'] as const, callbacks: ['account', 'callbacks'] as const, referral: ['account', 'referral'] as const,
};

// application tracker (E7)
export const listApplications = () => get<MyApplicationSummary[]>('/me/applications');
export const getApplication = (id: string) => get<ApplicationTracker>(`/me/applications/${encodeURIComponent(id)}`);
export const getTasks = () => get<AccountTask[]>('/me/tasks');

// inbox, channel preferences, push (E8)
export async function getInbox(p: { page: number; unread: boolean }) {
  const r = await http.get<{ data: InboxItem[]; meta: { page: number; pageSize: number; total: number; unread: number } }>('/me/notifications', { params: { page: p.page, pageSize: 20, ...(p.unread ? { unread: 'true' } : {}) } });
  return { items: r.data.data, ...r.data.meta };
}
export const getUnread = () => get<{ unread: number }>('/me/notifications/unread-count');
export const markRead = (id: string) => post(`/me/notifications/${id}/read`);
export const markAllRead = () => post<{ updated: number }>('/me/notifications/read-all');
export const getChannelPrefs = () => get<ChannelPrefs>('/account/channel-preferences');
export const putChannelPref = (b: { channel: string; purpose: string; optIn: boolean; explicit?: boolean; statementHash?: string }) => put('/account/channel-preferences', b);
export const getPushConfig = () => get<PushConfig>('/me/push-subscription');
export const subscribePush = (b: { endpoint: string; keys: { p256dh: string; auth: string } }) => post('/me/push-subscription', b);
export const unsubscribePush = (endpoint: string) => del('/me/push-subscription', { data: { endpoint } });
export const testPush = () => post<{ delivered: boolean; attempts: { channel: string; outcome: string }[] }>('/me/push-subscription/test');

// reviews, callbacks, referral (E7/E11)
export const getMyReviews = () => get<MyReview[]>('/me/reviews');
export const getEligibleReviews = () => get<EligibleReview[]>('/me/reviews/eligible');
export const createReview = (b: { productSlug: string; rating: number; title?: string; body: string }) => post<MyReview>('/me/reviews', b);
export const getMyCallbacks = () => get<MyCallback[]>('/me/callbacks');
export const cancelCallback = (id: string) => del(`/me/callbacks/${id}`);
export const getReferral = () => get<MyReferral>('/me/referral');
export const applyReferral = (code: string) => post('/me/referral/apply', { code });
