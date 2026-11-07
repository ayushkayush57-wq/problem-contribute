import { WhatsAppPort, WhatsAppTemplateMessage } from '../ports';

export interface WhatsAppCloudConfig {
  accessToken: string;
  phoneNumberId: string;
  baseUrl: string;
  timeoutMs: number;
}

/**
 * WhatsApp Business Cloud API adapter (Meta Graph API) - production-shaped skeleton.
 * Business-initiated messages MUST be pre-approved templates (name + language + positional variables); the caller has
 * already verified an active, evidenced opt-in. Free text is only deliverable inside the 24h service window.
 * Not exercised against Meta in this repository: covered by a mocked-fetch unit test only.
 */
export class WhatsAppCloudAdapter implements WhatsAppPort {
  readonly provider = 'whatsapp-cloud';
  readonly isSimulator = false;

  constructor(
    private readonly cfg: WhatsAppCloudConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async post(body: Record<string, unknown>): Promise<{ providerRef: string }> {
    const res = await this.fetchImpl(
      `${this.cfg.baseUrl.replace(/\/$/, '')}/${this.cfg.phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...body,
        }),
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      },
    );
    if (!res.ok) throw new Error(`WhatsApp Cloud API responded ${res.status}`); // never echo the body: may contain the number
    const json = (await res.json()) as { messages?: { id?: string }[] };
    const id = json.messages?.[0]?.id;
    if (!id) throw new Error('WhatsApp Cloud API returned no message id');
    return { providerRef: id };
  }

  /** `to` is the normalised 10-digit Indian mobile; the API wants E.164 digits without '+'. */
  private e164(to: string): string {
    return to.length === 10 ? `91${to}` : to.replace(/^\+/, '');
  }

  send(to: string, text: string): Promise<{ providerRef: string }> {
    return this.post({
      to: this.e164(to),
      type: 'text',
      text: { body: text, preview_url: false },
    });
  }

  sendTemplate(to: string, msg: WhatsAppTemplateMessage): Promise<{ providerRef: string }> {
    return this.post({
      to: this.e164(to),
      type: 'template',
      template: {
        name: msg.templateName,
        language: { code: msg.language },
        components: msg.variables.length
          ? [{ type: 'body', parameters: msg.variables.map((v) => ({ type: 'text', text: v })) }]
          : [],
      },
    });
  }
}
