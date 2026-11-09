import { BadGatewayException } from '@nestjs/common';
import { z } from 'zod';
import { VendorHttp } from '../vendor-http';
import { OcrPort, OcrRequest, OcrResult, sanitizeOcrFields } from './ocr.port';

const reply = z.object({
  fields: z
    .array(
      z.object({
        name: z.string().min(1).max(40),
        value: z.string().max(200),
        confidenceBps: z.number().int().min(0).max(10_000),
      }),
    )
    .max(40),
  overallConfidenceBps: z.number().int().min(0).max(10_000).optional(),
});

/**
 * Production-shaped skeleton (OCR_PROVIDER=http_generic). Canonical contract (documented in docs/wave2-b-vault.md):
 * `POST {OCR_BASE_URL}/v1/ocr/extract {kind, mime, contentBase64, referenceId}` ->
 * `{fields:[{name,value,confidenceBps}], overallConfidenceBps?}`. Replies are validated with zod and filtered through
 * `sanitizeOcrFields` (unknown names and Aadhaar-like numbers are dropped). NOT verified against a live vendor: a thin
 * per-vendor mapper is the integration work still to be done under contract.
 */
export class HttpGenericOcr implements OcrPort {
  readonly provider = 'http_generic';
  readonly isSimulator = false;
  constructor(private readonly http: VendorHttp) {}

  async extract(req: OcrRequest): Promise<OcrResult> {
    const raw = await this.http.request(
      'POST',
      '/v1/ocr/extract',
      {
        kind: req.kind,
        mime: req.mime,
        contentBase64: req.data.toString('base64'),
        referenceId: req.referenceId,
      },
      req.referenceId,
    );
    const p = reply.safeParse(raw);
    if (!p.success) throw new BadGatewayException('The provider returned an unexpected response');
    const fields = sanitizeOcrFields(req.kind, p.data.fields);
    const overall =
      p.data.overallConfidenceBps ??
      (fields.length
        ? Math.round(fields.reduce((s, f) => s + f.confidenceBps, 0) / fields.length)
        : 0);
    return { provider: this.provider, simulated: false, fields, overallConfidenceBps: overall };
  }
}
