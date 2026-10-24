import { ApiError } from '@/lib/api/client';

/** Server field path (as in class-validator messages) -> form field name. Unlisted paths map to themselves. */
const LOAN: Record<string, string> = {
  minAmountMinor: 'minAmount', maxAmountMinor: 'maxAmount', minRateBps: 'minRate', maxRateBps: 'maxRate', aprBps: 'apr',
  processingFeeBpsMin: 'feeMin', processingFeeBpsMax: 'feeMax', minMonthlyIncomeMinor: 'minIncome',
};
const INS: Record<string, string> = { minCoverMinor: 'minCover', maxCoverMinor: 'maxCover', deductibleMinor: 'deductible' };

export function serverPathToFormPath(path: string): string {
  const [head, ...rest] = path.split('.');
  if (head === 'loan' && rest[0]) return `loan.${LOAN[rest[0]] ?? rest[0]}`;
  if (head === 'insurance' && rest[0]) return `insurance.${INS[rest[0]] ?? rest[0]}`;
  return path;
}

export interface MappedErrors { fields: Record<string, string>; general: string[] }

/**
 * class-validator messages look like `loan.loanType must be longer than ...`, `attributes.0.key must match ...`
 * or `each value in benefits must be shorter than ...`. Parse the leading path; anything else is general.
 */
export function mapServerMessages(messages: string[]): MappedErrors {
  const fields: Record<string, string> = {}; const general: string[] = [];
  for (const m of messages) {
    const each = /^each value in ([\w.]+) (.*)$/.exec(m);
    const lead = /^([A-Za-z][\w]*(?:\.[\w]+)*) (.+)$/.exec(m);
    const path = each?.[1] ?? lead?.[1];
    const rest = each?.[2] ?? lead?.[2];
    // a single lowercase word followed by prose could be a normal sentence ("Slug already in use"); require camelCase/dotted/known shape
    if (path && rest && (path.includes('.') || /^[a-z]+[A-Z]/.test(path) || KNOWN_ROOTS.has(path))) {
      const key = serverPathToFormPath(path);
      fields[key] = fields[key] ? `${fields[key]}; ${rest}` : rest;
    } else general.push(m);
  }
  return { fields, general };
}
const KNOWN_ROOTS = new Set(['name', 'slug', 'summary', 'description', 'benefits', 'sortOrder', 'dataSource', 'lastVerifiedAt', 'metaTitle', 'metaDescription', 'faqs', 'disclaimers', 'documentsRequired', 'partnerApplyUrl', 'loan', 'insurance', 'attributes', 'categoryId', 'partnerId', 'legalName', 'displayName', 'type', 'contactEmail', 'contactPhone', 'coverage', 'internalNotes', 'contactName', 'key', 'vertical', 'reference', 'effectiveFrom', 'effectiveTo', 'adapter', 'mode', 'secretRef', 'webhookSecret', 'reason', 'title', 'bodyMarkdown', 'excerpt', 'authorId', 'canonicalPath', 'question', 'answer', 'category', 'fromPath', 'toPath', 'statusCode', 'purpose', 'text', 'altText', 'bio', 'credentials', 'dailyCap', 'publishAt', 'sources', 'relatedSlugs', 'parentSlug', 'ogTitle', 'ogDescription']);

export function messagesOf(e: unknown): string[] {
  if (e instanceof ApiError) return e.validationMessages.length ? e.validationMessages : [e.message];
  return [e instanceof Error ? e.message : 'Something went wrong'];
}

/** Publish failures carry `detail = { message, problems: string[] }`. */
export function publishProblems(e: unknown): string[] | null {
  if (!(e instanceof ApiError)) return null;
  const d = e.problem.detail;
  if (d && typeof d === 'object' && !Array.isArray(d) && Array.isArray((d as { problems?: unknown }).problems)) {
    return ((d as { problems: unknown[] }).problems).map(String);
  }
  return null;
}

/** Friendly text for known backend 500s (no 409/404 mapping server-side, see contract gaps). */
export function friendlyServerError(e: unknown, ctx: { dupKey?: string; unknownId?: string }): string | null {
  if (e instanceof ApiError && e.status >= 500) {
    if (ctx.dupKey) return ctx.dupKey;
    if (ctx.unknownId) return ctx.unknownId;
  }
  return null;
}
