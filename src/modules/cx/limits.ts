/** Per-route rate limits; THROTTLE_CX_PER_MINUTE overrides all of them (tests, load tests). Evaluated per request. */
export const cxLimit =
  (n: number): (() => number) =>
  () =>
    Number(process.env.THROTTLE_CX_PER_MINUTE ?? n);
