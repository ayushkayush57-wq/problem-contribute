import { get, post, del } from '@/lib/api/client';

export interface ChatConfig {
  enabled: boolean;
  simulated: boolean;
  provider: string;
  maxMessageChars: number;
  disclosure: string;
  transcriptConsentText: string;
}
export interface ChatSession {
  sessionId: string;
  token: string;
  simulated: boolean;
  transcriptSaved: boolean;
}
export interface Citation {
  kind: string;
  id: string;
  url: string;
  title: string;
  ref?: string;
}
export interface ChatAction {
  type: 'link' | 'offer_callback';
  label: string;
  url?: string;
}
export interface ChatReply {
  message: {
    id: string;
    content: string;
    citations: Citation[];
    simulated: boolean;
    behaviour: string;
    flags: Record<string, boolean>;
  };
  actions: ChatAction[];
  quickReplies: string[];
  piiWarning: boolean;
  transcriptSaved: boolean;
}

const hdr = (token: string) => ({ headers: { 'X-Chat-Token': token } });

export const chatKeys = { config: ['chat', 'config'] as const };
export const getChatConfig = () => get<ChatConfig>('/chat/config');
export const startSession = (locale: string, transcriptConsent: boolean) =>
  post<ChatSession>('/chat/sessions', { locale, transcriptConsent });
export const sendMessage = (s: ChatSession, message: string, locale: string) =>
  post<ChatReply>(`/chat/sessions/${s.sessionId}/messages`, { message, locale }, hdr(s.token));
export const setConsent = (s: ChatSession, granted: boolean) =>
  post<{ transcriptSaved: boolean }>(
    `/chat/sessions/${s.sessionId}/consent`,
    { granted },
    hdr(s.token),
  );
export const sendFeedback = (s: ChatSession, messageId: string, rating: 1 | -1) =>
  post(`/chat/sessions/${s.sessionId}/feedback`, { messageId, rating }, hdr(s.token));
export const escalate = (s: ChatSession, body: { phone: string; consent: true; topic?: string }) =>
  post<{ callback: { id: string; note: string } }>(
    `/chat/sessions/${s.sessionId}/escalate`,
    { ...body, reason: 'USER_REQUEST' },
    hdr(s.token),
  );
export const closeSession = (s: ChatSession) => del(`/chat/sessions/${s.sessionId}`, hdr(s.token));

/** Indian mobile number as typed by the user (the number goes straight to the callbacks API, never through the assistant). */
export const validPhone = (v: string): boolean =>
  /^(\+?91)?[6-9]\d{9}$/.test(v.replace(/[\s-]/g, ''));

/** Messages the user could type that look like a secret: warn before sending. */
export const looksSensitive = (v: string): boolean =>
  /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/.test(v) ||
  /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/.test(v) ||
  /\b(?:otp|cvv|pin)\b\D{0,15}\d{3,8}/i.test(v) ||
  /\b\d{13,19}\b/.test(v.replace(/[ -]/g, ''));
