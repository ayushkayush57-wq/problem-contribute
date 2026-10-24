import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { ClickClass, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

type ClickRow = Prisma.ClickEventCreateManyInput;

/**
 * Takes clicks off the request path: the redirect returns immediately, rows are written in batches.
 * Trade-off (documented): a hard crash can lose up to FLUSH_MS of clicks; they are never payable evidence on their own.
 */
@Injectable()
export class ClickBuffer implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(ClickBuffer.name);
  private rows: ClickRow[] = [];
  private timer?: NodeJS.Timeout;
  private flushing?: Promise<void>;
  static readonly FLUSH_MS = 1000;
  static readonly MAX_BATCH = 500;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.flush(), ClickBuffer.FLUSH_MS);
    this.timer.unref();
  }

  add(row: ClickRow): void {
    this.rows.push(row);
    if (this.rows.length >= ClickBuffer.MAX_BATCH) void this.flush();
  }

  async flush(): Promise<void> {
    if (this.flushing) await this.flushing;
    if (this.rows.length === 0) return;
    const batch = this.rows.splice(0, this.rows.length);
    this.flushing = this.write(batch).finally(() => {
      this.flushing = undefined;
    });
    await this.flushing;
  }

  /**
   * One poison row (e.g. a click for a link that was just deleted) must never block the rest:
   * on batch failure fall back to row-by-row, dropping rows with permanent errors and re-queuing the rest.
   */
  private async write(batch: ClickRow[]): Promise<void> {
    try {
      await this.prisma.clickEvent.createMany({ data: batch, skipDuplicates: true });
      return;
    } catch (e) {
      this.log.warn(
        `click batch of ${batch.length} failed (${e instanceof Error ? e.message.split('\n').pop() : e}); retrying row by row`,
      );
    }
    const retry: ClickRow[] = [];
    for (const row of batch) {
      try {
        await this.prisma.clickEvent.createMany({ data: [row], skipDuplicates: true });
      } catch (e) {
        const permanent =
          e instanceof Prisma.PrismaClientKnownRequestError &&
          ['P2003', 'P2000', 'P2002', 'P2004'].includes(e.code);
        if (permanent) this.dropped++;
        else retry.push(row);
      }
    }
    if (retry.length) this.rows.unshift(...retry.slice(0, 5000));
  }

  dropped = 0;

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  pending(): number {
    return this.rows.length;
  }
}

export const BOT_UA =
  /bot|crawl|spider|slurp|curl|wget|python-requests|httpclient|headless|phantom|scrapy|monitor|preview|facebookexternalhit|embedly/i;

export function classify(
  ua: string | undefined,
  ipRecent: number,
): { klass: ClickClass; reason?: string } {
  if (!ua || ua.length < 8) return { klass: 'SUSPECTED_BOT', reason: 'missing user agent' };
  if (BOT_UA.test(ua)) return { klass: 'SUSPECTED_BOT', reason: 'bot user agent' };
  if (ipRecent > 30)
    return { klass: 'SUSPECTED_BOT', reason: 'velocity: >30 clicks/min from one address' };
  return { klass: 'VALID' };
}
