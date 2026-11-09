import { CachePort, decodeValue, encodeValue } from '../../src/infrastructure/cache/cache.port';
import {
  CacheThrottlerStorage,
  SharedTtlCache,
} from '../../src/infrastructure/cache/cache.service';
import { MemoryCache } from '../../src/infrastructure/cache/memory.cache';
import { RedisCache, RedisLike } from '../../src/infrastructure/cache/redis.cache';

/**
 * In-process stand-in for the slice of ioredis that RedisCache uses. `eval` re-implements HIT_SCRIPT in JS (the
 * Lua itself is exercised against a real Redis when REDIS_TEST_URL is set, see the last describe block).
 */
class FakeRedis implements RedisLike {
  store = new Map<string, { v: string; exp: number }>();
  down = false;
  private live(k: string) {
    const e = this.store.get(k);
    if (e && e.exp <= Date.now()) this.store.delete(k);
    return this.store.get(k);
  }
  private chk() {
    if (this.down) throw new Error('ECONNREFUSED');
  }
  get(k: string) {
    this.chk();
    return Promise.resolve(this.live(k)?.v ?? null);
  }
  set(k: string, v: string, _m: 'PX', ttl: number) {
    this.chk();
    this.store.set(k, { v, exp: Date.now() + ttl });
    return Promise.resolve('OK');
  }
  del(...ks: string[]) {
    this.chk();
    ks.forEach((k) => this.store.delete(k));
    return Promise.resolve(ks.length);
  }
  scan(_c: string, _m: 'MATCH', pattern: string) {
    this.chk();
    let src = '';
    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i]!;
      if (ch === '\\') src += pattern[++i]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      else if (ch === '*') src += '.*';
      else src += ch.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
    const re = new RegExp(`^${src}$`);
    return Promise.resolve([
      '0',
      [...this.store.keys()].filter((k) => this.live(k) && re.test(k)),
    ] as [string, string[]]);
  }
  eval(_s: string, _n: number, ...a: (string | number)[]) {
    this.chk();
    const [k, blk, ttl, limit, block] = [
      String(a[0]),
      String(a[1]),
      Number(a[2]),
      Number(a[3]),
      Number(a[4]),
    ];
    const b = this.live(blk);
    if (b)
      return Promise.resolve([
        Number(this.live(k)?.v ?? 0),
        (this.live(k)?.exp ?? 0) - Date.now(),
        1,
        b.exp - Date.now(),
      ]);
    const cur = this.live(k);
    const hits = (cur ? Number(cur.v) : 0) + 1;
    this.store.set(k, { v: String(hits), exp: cur ? cur.exp : Date.now() + ttl });
    const left = this.store.get(k)!.exp - Date.now();
    if (hits > limit) {
      if (block > 0) {
        this.store.set(blk, { v: '1', exp: Date.now() + block });
        return Promise.resolve([hits, left, 1, block]);
      }
      return Promise.resolve([hits, left, 1, 0]);
    }
    return Promise.resolve([hits, left, 0, 0]);
  }
  ping() {
    this.chk();
    return Promise.resolve('PONG');
  }
  quit() {
    return Promise.resolve('OK');
  }
}

const implementations: [string, () => { port: CachePort; fake?: FakeRedis }][] = [
  ['MemoryCache', () => ({ port: new MemoryCache() })],
  [
    'RedisCache (fake client)',
    () => {
      const fake = new FakeRedis();
      return { port: new RedisCache(fake, 't'), fake };
    },
  ],
];

describe.each(implementations)('CachePort contract: %s', (_name, make) => {
  let port: CachePort;
  beforeEach(() => {
    port = make().port;
  });

  it('get/set/del with expiry', async () => {
    expect(await port.get('a')).toBeNull();
    await port.set('a', '1', 60_000);
    expect(await port.get('a')).toBe('1');
    await port.del('a');
    expect(await port.get('a')).toBeNull();
    await port.set('short', 'x', 30);
    await new Promise((r) => setTimeout(r, 60));
    expect(await port.get('short')).toBeNull();
    await port.set('never', 'x', 0); // a zero TTL stores nothing
    expect(await port.get('never')).toBeNull();
  });

  it('delPrefix removes only that prefix', async () => {
    await port.set('catalog:list:1', 'a', 60_000);
    await port.set('catalog:list:2', 'b', 60_000);
    await port.set('rates:1', 'c', 60_000);
    await port.delPrefix('catalog:');
    expect(await port.get('catalog:list:1')).toBeNull();
    expect(await port.get('catalog:list:2')).toBeNull();
    expect(await port.get('rates:1')).toBe('c');
  });

  it('hit counts a window, flags over-limit, and a block outlives the window', async () => {
    const r = [];
    for (let i = 0; i < 4; i++) r.push(await port.hit('ip1', 60_000, 3, 0));
    expect(r.map((x) => x.blocked)).toEqual([false, false, false, true]);
    expect(r[3]!.totalHits).toBe(4);
    expect(r[0]!.ttlMs).toBeGreaterThan(0);
    // separate keys are independent
    expect((await port.hit('ip2', 60_000, 3, 0)).blocked).toBe(false);
    // block duration
    for (let i = 0; i < 3; i++) await port.hit('c', 80, 2, 400);
    expect((await port.hit('c', 80, 2, 400)).blocked).toBe(true);
    await new Promise((res) => setTimeout(res, 120)); // window over, block still on
    const still = await port.hit('c', 80, 2, 400);
    expect(still.blocked).toBe(true);
    expect(still.blockMs).toBeGreaterThan(0);
    await new Promise((res) => setTimeout(res, 400));
    expect((await port.hit('c', 80, 2, 400)).blocked).toBe(false);
  });

  it('is atomic under concurrency: exactly `limit` pass', async () => {
    const rs = await Promise.all(
      Array.from({ length: 50 }, () => port.hit('burst', 60_000, 10, 0)),
    );
    expect(rs.filter((x) => !x.blocked)).toHaveLength(10);
  });

  it('adapts to the throttler storage record shape (seconds)', async () => {
    const s = new CacheThrottlerStorage(port);
    const a = await s.increment('k', 60_000, 1, 30_000, 'default');
    expect(a).toMatchObject({ totalHits: 1, isBlocked: false });
    expect(a.timeToExpire).toBeGreaterThan(0);
    const b = await s.increment('k', 60_000, 1, 30_000, 'default');
    expect(b).toMatchObject({ isBlocked: true });
    expect(b.timeToBlockExpire).toBeGreaterThan(0);
  });

  it('SharedTtlCache loads once per key and clear() reloads', async () => {
    const c = new SharedTtlCache<{ n: number; at: Date; big: bigint }>(port, 'ns', 60_000);
    let loads = 0;
    const load = () =>
      Promise.resolve({
        n: ++loads,
        at: new Date('2026-01-02T03:04:05Z'),
        big: 12345678901234567890n,
      });
    const first = await c.getOrLoad('k', load);
    const second = await c.getOrLoad('k', load);
    expect(loads).toBe(1);
    expect(second).toBe(first);
    c.clear();
    await new Promise((r) => setTimeout(r, 10));
    const third = await c.getOrLoad('k', load);
    expect(third.n).toBe(2);
  });
});

describe('RedisCache only', () => {
  it('shares values between two instances (two API processes) and round-trips bigint and Date', async () => {
    const fake = new FakeRedis();
    const a = new SharedTtlCache<{ big: bigint; at: Date }>(
      new RedisCache(fake, 'p'),
      'catalog',
      60_000,
    );
    const b = new SharedTtlCache<{ big: bigint; at: Date }>(
      new RedisCache(fake, 'p'),
      'catalog',
      60_000,
    );
    let loads = 0;
    const load = () =>
      Promise.resolve((loads++, { big: 99n, at: new Date('2026-05-05T00:00:00Z') }));
    await a.getOrLoad('x', load);
    const fromB = await b.getOrLoad('x', load);
    expect(loads).toBe(1); // b was served by the shared level
    expect(fromB.big).toBe(99n);
    expect(fromB.at).toBeInstanceOf(Date);
    a.clear();
    await new Promise((r) => setTimeout(r, 10));
    expect(await new RedisCache(fake, 'p').get('catalog:x')).toBeNull();
  });

  it('degrades to per-process behaviour when Redis is down, and recovers', async () => {
    const fake = new FakeRedis();
    const port = new RedisCache(fake, 'd');
    await port.set('k', 'v', 60_000);
    fake.down = true;
    expect(await port.ping()).toBe(false);
    // no throw: limits keep working in-process, caches simply miss/hit locally
    const hits = [];
    for (let i = 0; i < 3; i++) hits.push(await port.hit('z', 60_000, 2, 0));
    expect(hits.map((h) => h.blocked)).toEqual([false, false, true]);
    await port.set('local', 'yes', 60_000);
    expect(await port.get('local')).toBe('yes');
    expect(port.degradedCount).toBeGreaterThan(0);
    fake.down = false;
    expect(await port.ping()).toBe(true);
    expect(await port.get('k')).toBe('v');
  });

  it('namespaces keys with the prefix and escapes glob characters in delPrefix', async () => {
    const fake = new FakeRedis();
    const port = new RedisCache(fake, 'ns');
    await port.set('a*b:1', 'x', 60_000);
    await port.set('axb:1', 'y', 60_000);
    await port.delPrefix('a*b:');
    expect(await port.get('a*b:1')).toBeNull();
    expect(await port.get('axb:1')).toBe('y');
    expect([...fake.store.keys()].every((k) => k.startsWith('ns:'))).toBe(true);
  });
});

describe('value codec', () => {
  it('round-trips nested bigint and Date, leaves other values alone', () => {
    const v = { a: 1n, b: [new Date('2026-01-01T00:00:00Z')], c: { d: 'x', e: null, f: 2.5 } };
    expect(decodeValue(encodeValue(v))).toEqual(v);
    expect(decodeValue<{ $big: number }>('{"$big":5}')).toEqual({ $big: 5 });
  });
});

// Real Redis (optional): REDIS_TEST_URL=redis://127.0.0.1:16390 pnpm test -- cache. Not required in CI.
const REAL = process.env.REDIS_TEST_URL;
(REAL ? describe : describe.skip)('RedisCache against a real Redis (REDIS_TEST_URL)', () => {
  it('runs the same contract, including the Lua limiter', async () => {
    const port = RedisCache.connect(REAL!, `u${Date.now()}`);
    try {
      for (let i = 0; i < 30 && !(await port.ping()); i++)
        await new Promise((r) => setTimeout(r, 100)); // connection warm-up
      expect(await port.ping()).toBe(true);
      await port.set('k', 'v', 60_000);
      expect(await port.get('k')).toBe('v');
      await port.delPrefix('k');
      expect(await port.get('k')).toBeNull();
      const rs = await Promise.all(
        Array.from({ length: 40 }, () => port.hit('burst', 60_000, 7, 0)),
      );
      expect(rs.filter((x) => !x.blocked)).toHaveLength(7);
      expect(port.degradedCount).toBe(0);
    } finally {
      await port.close();
    }
  });
});
