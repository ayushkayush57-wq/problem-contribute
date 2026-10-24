/** Tiny bounded TTL cache for PUBLIC, identical-for-everyone data. Never put per-user data in here. */
export class TtlCache<V> {
  private readonly map = new Map<string, { at: number; value: V }>();
  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500,
  ) {}

  async getOrLoad(key: string, load: () => Promise<V>): Promise<V> {
    if (this.ttlMs <= 0) return load();
    const hit = this.map.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.value;
    const value = await load();
    if (this.map.size >= this.maxEntries) this.map.clear(); // crude but bounded; entries are cheap to rebuild
    this.map.set(key, { at: Date.now(), value });
    return value;
  }

  clear(): void {
    this.map.clear();
  }
}
