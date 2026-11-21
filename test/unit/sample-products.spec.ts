import { excludeSamples } from '../../src/common/sample-products';

describe('excludeSamples', () => {
  it('hides sample products from public queries by default', () => {
    expect(excludeSamples({ PUBLIC_INCLUDE_SAMPLES: false })).toEqual({ isSample: false });
  });

  it('adds no filter only when the dev switch is on', () => {
    expect(excludeSamples({ PUBLIC_INCLUDE_SAMPLES: true })).toEqual({});
  });
});
