import { del, get, page, patch, post, put } from '@/lib/api/client';

const A = '/admin/chatbot';
export const SOURCE_KINDS = ['PRODUCT', 'GLOSSARY', 'CONTENT', 'FAQ', 'LENDER', 'POLICY'] as const;
export interface Overview {
  knowledge: { total: number; kinds: { kind: string; active: number; disabled: number }[]; lastIndexedAt: string | null; vectorSearch: boolean };
  spend: { tokens: number; estimatedUsd: number; tokenLimit: number; costLimitUsd: number | null };
  enabled: boolean; adapter: { provider: string; simulated: boolean }; usage: { sessions: number; userMessages: number };
}
export interface Chunk { id: string; sourceKind: string; sourceId: string; locale: string; title: string | null; url: string | null; text: string; active: boolean; admin: boolean; updatedAt: string }
export interface Sandbox {
  reply: { text: string; behaviour: string; citations: { url: string; title: string }[]; flags: Record<string, unknown>; model: string; simulated: boolean; tokens: { in: number; out: number }; userMessageAfterRedaction: string };
  retrieved: { id: string; kind: string; sourceId: string; locale: string; title: string | null; url: string | null; score: number; coverage: number; preview: string }[];
}
export interface Stats { days: number; up: number; down: number; helpfulRatio: number | null; behaviours: { behaviour: string; count: number }[]; recentNegative: { messageId: string; session: string; behaviour: string | null; reason: string | null; at: string }[] }
export interface SessionRow { id: string; locale: string; status: string; startedAt: string; transcriptSaved: boolean; signedIn: boolean; messages: number; escalations: number }
export interface Transcript { id: string; status: string; transcriptSaved: boolean; messages: { id: string; role: string; content: string; flags: Record<string, unknown>; at: string; feedback: { rating: number; reason: string | null }[] }[] }

export const ck = { overview: ['chatbot', 'overview'] as const, chunks: ['chatbot', 'chunks'] as const, stats: ['chatbot', 'stats'] as const, sessions: ['chatbot', 'sessions'] as const };
export const getOverview = () => get<Overview>(`${A}/overview`);
export const reindex = (kind?: string) => post<{ created: number; updated: number; deleted: number; unchanged: number }>(`${A}/reindex`, kind ? { kind } : {});
export const listChunks = (p: object) => page<Chunk>(`${A}/chunks`, p);
export const setChunkActive = (id: string, active: boolean) => patch(`${A}/chunks/${id}`, { active });
export const saveFaq = (id: string | null, b: { question: string; answer: string; locale: string; url?: string }) => (id ? put<{ sanitized: boolean }>(`${A}/faqs/${id}`, b) : post<{ sanitized: boolean }>(`${A}/faqs`, b));
export const deleteFaq = (id: string) => del(`${A}/faqs/${id}`);
export const runSandbox = (prompt: string, locale: string) => post<Sandbox>(`${A}/sandbox`, { prompt, locale });
export const getStats = () => get<Stats>(`${A}/feedback/stats`);
export const listSessions = (p: object) => page<SessionRow>(`${A}/sessions`, p);
export const getTranscript = (id: string) => get<Transcript>(`${A}/sessions/${id}/messages`);
