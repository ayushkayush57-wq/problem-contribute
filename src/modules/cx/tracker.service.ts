import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { customerStatus } from '../customers/customers.controller';

type AppStatus =
  | 'STARTED'
  | 'DOCUMENTS_PENDING'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'DISBURSED'
  | 'POLICY_ISSUED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'COMPLETED';

/** Customer-safe wording per application status: what it means and what happens next. Never exposes internal notes. */
export const STATUS_COPY: Record<AppStatus, { title: string; explain: string; next: string }> = {
  STARTED: {
    title: 'Application started',
    explain: 'Your application has been opened with the provider.',
    next: 'Complete any document or information requests shown below so the provider can proceed.',
  },
  DOCUMENTS_PENDING: {
    title: 'Documents needed',
    explain: 'The provider is waiting for documents from you.',
    next: 'Upload the pending documents below. Your application cannot move forward until they are received.',
  },
  SUBMITTED: {
    title: 'Submitted to the provider',
    explain: 'Your application and documents have been submitted for review.',
    next: 'No action needed unless the provider asks for more information. We will update this page and notify you.',
  },
  UNDER_REVIEW: {
    title: 'Under review',
    explain: 'The provider is reviewing your application.',
    next: 'Keep an eye on this page for information requests. Decisions are made by the provider, not by Fincaploan.',
  },
  APPROVED: {
    title: 'Approved by the provider',
    explain:
      'The provider has approved your application. Final terms are set out in the provider’s own documents.',
    next: 'Follow the provider’s instructions to accept the offer and complete any remaining steps.',
  },
  REJECTED: {
    title: 'Not approved',
    explain: 'The provider was unable to approve this application.',
    next: 'You can contact the provider for details, or explore other products. Reasons shown are those shared by the provider.',
  },
  DISBURSED: {
    title: 'Loan disbursed',
    explain: 'The provider has disbursed the loan.',
    next: 'Repayment is managed by the provider; refer to your loan agreement for the schedule.',
  },
  POLICY_ISSUED: {
    title: 'Policy issued',
    explain: 'The insurer has issued your policy.',
    next: 'Keep your policy documents safe. Renewal and claims are handled by the insurer.',
  },
  CANCELLED: {
    title: 'Cancelled',
    explain: 'This application was cancelled.',
    next: 'You can start a new enquiry at any time.',
  },
  EXPIRED: {
    title: 'Expired',
    explain: 'This application expired before it was completed.',
    next: 'You can start a new enquiry at any time.',
  },
  COMPLETED: {
    title: 'Completed',
    explain: 'This application is complete.',
    next: 'You can share your experience by leaving a review.',
  },
};

const OPEN_STATUSES = new Set<AppStatus>([
  'STARTED',
  'DOCUMENTS_PENDING',
  'SUBMITTED',
  'UNDER_REVIEW',
]);
export const COMPLETED_STATUSES: AppStatus[] = ['DISBURSED', 'POLICY_ISSUED', 'COMPLETED'];

const DOC_LABEL: Record<string, string> = {
  REQUESTED: 'Waiting for you',
  PENDING_SCAN: 'Received, being checked',
  UPLOADED: 'Received',
  VERIFIED: 'Accepted',
  REJECTED: 'Needs to be replaced',
  INFECTED: 'Needs to be replaced',
};

/** Reviewer notes are shown to the customer, so strip anything that looks like an identifier. */
export function safeNote(note: string | null | undefined): string | null {
  if (!note) return null;
  const cleaned = note
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[removed]')
    .replace(/\d[\d\s-]{5,}\d/g, '[removed]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
  return cleaned || null;
}

const productSelect = {
  id: true,
  slug: true,
  name: true,
  category: { select: { key: true, name: true, vertical: true } },
  loan: { select: { expectedTatHours: true } },
} satisfies Prisma.ProductSelect;
type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

const include = {
  documents: { orderBy: { createdAt: 'asc' } },
  infoRequests: { orderBy: { createdAt: 'asc' } },
  events: { orderBy: { id: 'asc' } },
  lead: {
    select: {
      id: true,
      createdAt: true,
      events: { orderBy: { id: 'asc' } },
    },
  },
} satisfies Prisma.ApplicationInclude;

type AppRow = Prisma.ApplicationGetPayload<{ include: typeof include }> & { product: ProductRow };
type PartnerRow = {
  displayName: string;
  customerCarePhone: string | null;
  customerCareEmail: string | null;
  customerCareUrl: string | null;
};

@Injectable()
export class TrackerService {
  constructor(private readonly prisma: PrismaService) {}

  private async customerId(userId: string): Promise<string> {
    const c = await this.prisma.customer.findUnique({
      where: { userId },
      select: { id: true, anonymizedAt: true },
    });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c.id;
  }

  private async partners(ids: string[]) {
    const rows = await this.prisma.partner.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        publicId: true,
        displayName: true,
        customerCarePhone: true,
        customerCareEmail: true,
        customerCareUrl: true,
      },
    });
    return new Map(rows.map((p) => [p.id, p]));
  }

  private async products(ids: string[]) {
    const rows = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: productSelect,
    });
    return new Map(rows.map((p) => [p.id, p]));
  }

  async list(userId: string) {
    const customerId = await this.customerId(userId);
    const rows = await this.prisma.application.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include,
    });
    const [partners, products] = await Promise.all([
      this.partners(rows.map((r) => r.partnerId)),
      this.products(rows.map((r) => r.productId)),
    ]);
    return rows.map((a) =>
      this.view(
        { ...a, product: products.get(a.productId)! },
        partners.get(a.partnerId) ?? null,
        false,
      ),
    );
  }

  async detail(userId: string, publicId: string) {
    const customerId = await this.customerId(userId);
    const a = await this.prisma.application.findFirst({
      where: { publicId, customerId },
      include,
    });
    if (!a) throw new NotFoundException();
    const [partners, products] = await Promise.all([
      this.partners([a.partnerId]),
      this.products([a.productId]),
    ]);
    return this.view(
      { ...a, product: products.get(a.productId)! },
      partners.get(a.partnerId) ?? null,
      true,
    );
  }

  /** Action items across all open applications, for the account overview. Only real, existing work items. */
  async tasks(userId: string) {
    const customerId = await this.customerId(userId);
    const apps = await this.prisma.application.findMany({
      where: { customerId, status: { in: [...OPEN_STATUSES] } },
      include: { documents: true, infoRequests: { where: { status: 'OPEN' } } },
      orderBy: { createdAt: 'desc' },
    });
    const names = await this.products(apps.map((a) => a.productId));
    const tasks: {
      kind: 'UPLOAD_DOCUMENT' | 'ANSWER_INFO_REQUEST' | 'REVIEW_EXPERIENCE';
      applicationId: string;
      reference: string;
      title: string;
      detail: string | null;
      link: string;
    }[] = [];
    for (const a of apps) {
      for (const d of a.documents.filter((x) =>
        ['REQUESTED', 'REJECTED', 'INFECTED'].includes(x.status),
      ))
        tasks.push({
          kind: 'UPLOAD_DOCUMENT',
          applicationId: a.publicId,
          reference: a.reference,
          title: `${d.status === 'REQUESTED' ? 'Upload' : 'Re-upload'} ${d.docType.replace(/_/g, ' ')}`,
          detail: `${names.get(a.productId)?.name ?? 'Application'} - ${a.reference}`,
          link: `/account/applications/${a.publicId}`,
        });
      for (const r of a.infoRequests)
        tasks.push({
          kind: 'ANSWER_INFO_REQUEST',
          applicationId: a.publicId,
          reference: a.reference,
          title: 'The provider needs more information',
          detail: r.message.slice(0, 140),
          link: `/account/applications/${a.publicId}`,
        });
    }
    const done = await this.prisma.application.findMany({
      where: { customerId, status: { in: COMPLETED_STATUSES } },
      orderBy: { updatedAt: 'desc' },
      take: 5,
    });
    const doneProducts = await this.products(done.map((d) => d.productId));
    const reviewed = await this.prisma.review.findMany({
      where: {
        customerId,
        productId: { in: done.map((d) => d.productId) },
        status: { not: 'REJECTED' },
      },
      select: { productId: true },
    });
    const have = new Set(reviewed.map((r) => r.productId));
    for (const a of done.filter((d) => !have.has(d.productId)))
      tasks.push({
        kind: 'REVIEW_EXPERIENCE',
        applicationId: a.publicId,
        reference: a.reference,
        title: `Review your experience with ${doneProducts.get(a.productId)?.name ?? 'this product'}`,
        detail: null,
        link: `/account/reviews?application=${a.publicId}`,
      });
    return tasks;
  }

  private view(a: AppRow, partner: PartnerRow | null, full: boolean) {
    const copy = STATUS_COPY[a.status as AppStatus];
    const openRequests = a.infoRequests.filter((r) => r.status === 'OPEN');
    const docs = a.documents.map((d) => ({
      id: d.id,
      docType: d.docType,
      status: d.status,
      statusLabel: DOC_LABEL[d.status] ?? d.status,
      rejectionReason:
        d.status === 'REJECTED'
          ? (safeNote(d.reviewNote) ??
            'The document could not be accepted. Please upload a clearer, complete copy.')
          : d.status === 'INFECTED'
            ? 'The file failed our security check. Please upload a clean copy.'
            : null,
      updatedAt: d.updatedAt,
    }));
    const tat = a.product.loan?.expectedTatHours ?? null;
    const base = {
      id: a.publicId,
      reference: a.reference,
      status: a.status,
      rejectionReason: a.rejectionReason,
      documents: docs.map((d) => ({ id: d.id, docType: d.docType, status: d.status })),
      openRequests: openRequests.map((r) => ({ id: r.id, message: r.message })),
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      product: {
        slug: a.product.slug,
        name: a.product.name,
        category: a.product.category.name,
        vertical: a.product.category.vertical,
      },
      lender: partner ? { name: partner.displayName } : null,
      statusSummary: { title: copy.title, explanation: copy.explain, nextStep: copy.next },
      pendingActions:
        openRequests.length +
        docs.filter((d) => ['REQUESTED', 'REJECTED', 'INFECTED'].includes(d.status)).length,
    };
    if (!full) return base;
    return {
      ...base,
      lender: partner
        ? {
            name: partner.displayName,
            customerCare: {
              phone: partner.customerCarePhone,
              email: partner.customerCareEmail,
              url: partner.customerCareUrl,
            },
          }
        : null,
      sla: {
        expectedTatHours: tat,
        text: tat
          ? `The provider states a typical turnaround of about ${tat} hours. This is an expectation, not a guarantee.`
          : 'The provider has not published a turnaround time for this product. We will notify you when the status changes.',
      },
      documentChecklist: docs,
      openRequests: openRequests.map((r) => ({
        id: r.id,
        message: r.message,
        createdAt: r.createdAt,
      })),
      timeline: this.timeline(a),
    };
  }

  /** Merges enquiry (lead) and application history into customer-safe, dated entries. No staff identities or notes. */
  private timeline(a: AppRow) {
    const out: { at: Date; kind: string; title: string; description: string | null }[] = [];
    out.push({
      at: a.lead.createdAt,
      kind: 'ENQUIRY',
      title: 'Enquiry received',
      description: `We received your enquiry for ${a.product.name}.`,
    });
    let lastLabel = 'RECEIVED';
    for (const e of a.lead.events) {
      if (e.type !== 'STATUS_CHANGE' || !e.toStatus) continue;
      const label = customerStatus(e.toStatus);
      if (label === lastLabel) continue;
      lastLabel = label;
      const t = LEAD_LABEL[label];
      if (t) out.push({ at: e.createdAt, kind: 'ENQUIRY', title: t.title, description: t.text });
    }
    for (const e of a.events) {
      const c = STATUS_COPY[e.toStatus as AppStatus];
      out.push({
        at: e.createdAt,
        kind: 'APPLICATION',
        title: c.title,
        description:
          e.toStatus === 'REJECTED' && a.rejectionReason
            ? `Reason shared by the provider: ${safeNote(a.rejectionReason)}`
            : c.explain,
      });
    }
    for (const r of a.infoRequests) {
      out.push({
        at: r.createdAt,
        kind: 'INFO_REQUEST',
        title: 'More information requested',
        description: r.message.slice(0, 200),
      });
      if (r.fulfilledAt)
        out.push({
          at: r.fulfilledAt,
          kind: 'INFO_REQUEST',
          title: 'You provided the requested information',
          description: null,
        });
    }
    return out.sort((x, y) => x.at.getTime() - y.at.getTime());
  }
}

const LEAD_LABEL: Record<string, { title: string; text: string } | undefined> = {
  IN_PROGRESS: {
    title: 'We are working on your enquiry',
    text: 'Our team has started handling your enquiry.',
  },
  WITH_PROVIDER: {
    title: 'Sent to the provider',
    text: 'Your details have been shared with the provider with your consent.',
  },
  PROCESSED: {
    title: 'Provider has processed your enquiry',
    text: 'The provider has acted on your enquiry.',
  },
  DECLINED_BY_PROVIDER: {
    title: 'Provider could not proceed',
    text: 'The provider was unable to proceed with your enquiry.',
  },
  CLOSED: { title: 'Enquiry closed', text: 'This enquiry has been closed.' },
};
