import { tokenize } from './text';

/**
 * Deterministic lexical retrieval (BM25) over knowledge chunks. No paid embeddings API is needed.
 * A vector provider can be added later through `EmbeddingPort`: when both the query and a chunk carry an embedding the
 * lexical score is blended with cosine similarity (`hybridWeight`). The `knowledge_chunks.embedding` column and
 * `embedding_model` are already in the schema; today they stay empty.
 */
export interface IndexedChunk {
  id: string;
  sourceKind: string;
  sourceId: string;
  locale: string;
  title: string | null;
  url: string | null;
  text: string;
  embedding?: number[];
}

export interface Hit {
  chunk: IndexedChunk;
  /** BM25 score (higher is better). */
  score: number;
  /** Share (0..1) of the query's distinct content terms that occur in this chunk. */
  coverage: number;
}

export interface EmbeddingPort {
  readonly model: string;
  embed(texts: string[]): Promise<number[][]>;
}

export function cosine(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

interface Doc {
  chunk: IndexedChunk;
  tf: Map<string, number>;
  len: number;
  surface: Set<string>;
}

const K1 = 1.4;
const B = 0.75;
const TITLE_BOOST = 3;

export class Bm25Index {
  private readonly docs: Doc[] = [];
  private readonly df = new Map<string, number>();
  private avgLen = 1;

  constructor(chunks: IndexedChunk[]) {
    let total = 0;
    for (const c of chunks) {
      const body = tokenize(c.text);
      const title = tokenize(c.title ?? '');
      const tf = new Map<string, number>();
      for (const t of body.terms) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of title.terms) tf.set(t, (tf.get(t) ?? 0) + TITLE_BOOST);
      const len = body.terms.length + title.terms.length * TITLE_BOOST;
      total += len;
      this.docs.push({ chunk: c, tf, len, surface: new Set([...body.surface, ...title.surface]) });
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    }
    this.avgLen = this.docs.length ? Math.max(1, total / this.docs.length) : 1;
  }

  get size(): number {
    return this.docs.length;
  }

  search(
    query: string,
    opts: {
      locale?: string;
      limit?: number;
      queryEmbedding?: number[];
      hybridWeight?: number;
    } = {},
  ): Hit[] {
    const q = tokenize(query);
    if (q.terms.length === 0 || this.docs.length === 0) return [];
    const qtf = new Map<string, number>();
    for (const t of q.terms) qtf.set(t, (qtf.get(t) ?? 0) + 1);
    const n = this.docs.length;
    const out: Hit[] = [];
    for (const d of this.docs) {
      if (opts.locale && d.chunk.locale !== opts.locale) continue;
      let score = 0;
      for (const [t, qf] of qtf) {
        const f = d.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score +=
          idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / this.avgLen))) * Math.min(qf, 2);
      }
      if (score <= 0) continue;
      if (opts.queryEmbedding && d.chunk.embedding?.length) {
        const w = opts.hybridWeight ?? 0.3;
        score = score * (1 - w) + cosine(opts.queryEmbedding, d.chunk.embedding) * w * 10;
      }
      const covered = q.surface.filter((s) => d.surface.has(s)).length;
      out.push({
        chunk: d.chunk,
        score,
        coverage: q.surface.length ? covered / q.surface.length : 0,
      });
    }
    out.sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
    return out.slice(0, opts.limit ?? 5);
  }
}
