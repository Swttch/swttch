import { describe, expect, it } from 'vitest';
import { normalizeUsage } from '../useUsageQuery';

describe('normalizeUsage', () => {
  it('keeps when the numbers were read, which can be long before the request (#766)', () => {
    expect(normalizeUsage({ status: 'ok', cached_at: '2026-12-05T18:09:40.000Z' }).cachedAt).toEqual(
      new Date('2026-12-05T18:09:40.000Z'),
    );
  });

  it('says nothing about the age when the backend did not', () => {
    expect(normalizeUsage({ status: 'ok' }).cachedAt).toBeNull();
  });
});
