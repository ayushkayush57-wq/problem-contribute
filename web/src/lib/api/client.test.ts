import { describe, expect, it } from 'vitest';
import { ApiError } from './client';

const problem = (status: number, detail: unknown) => ({ type: 'about:blank', title: 'x', status, code: 'FORBIDDEN', detail }) as never;

describe('ApiError', () => {
  it('detects step-up only from detail.code on a 403 (top-level code is plain FORBIDDEN)', () => {
    expect(new ApiError(problem(403, { message: 'Step-up authentication required', code: 'STEP_UP_REQUIRED' }), 403).stepUpRequired).toBe(true);
    expect(new ApiError(problem(403, 'Missing permission'), 403).stepUpRequired).toBe(false);
    expect(new ApiError(problem(401, { code: 'STEP_UP_REQUIRED' }), 401).stepUpRequired).toBe(false);
  });
  it('joins validation arrays and unwraps structured detail messages', () => {
    expect(new ApiError(problem(400, ['a must be x', 'b is required']), 400).message).toBe('a must be x\nb is required');
    expect(new ApiError(problem(409, { message: 'Consent text has changed', currentVersion: 3 }), 409).message).toBe('Consent text has changed');
    expect(new ApiError(problem(404, undefined), 404).message).toBe('x');
  });
});
