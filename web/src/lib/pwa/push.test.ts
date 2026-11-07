import { describe, expect, it } from 'vitest';
import { isPushSupported, registerServiceWorker, urlBase64ToUint8Array } from './push';

describe('push helpers', () => {
  it('decodes a base64url VAPID key', () => {
    const key = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
    const bytes = urlBase64ToUint8Array(key);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(0x04); // uncompressed P-256 point
  });

  it('degrades to unsupported instead of throwing when service workers are missing (jsdom)', async () => {
    expect(isPushSupported()).toBe(false);
    expect(await registerServiceWorker()).toBeNull();
  });
});
