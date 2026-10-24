/** Money is stored as BigInt minor units; JSON carries it as a decimal string to avoid precision loss. */
export function installBigIntJson(): void {
  if (!('toJSON' in BigInt.prototype)) {
    Object.defineProperty(BigInt.prototype, 'toJSON', {
      value(this: bigint) {
        return this.toString();
      },
      configurable: true,
    });
  }
}
