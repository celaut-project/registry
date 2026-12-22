import { describe, it, expect } from 'vitest';
import { claimPlanOf, parsePairLines } from './descriptorClaims';
import { mockDb } from './mockDb';
import { HASH_TYPE, utf8Text } from './registry/core.mjs';

const [A, B, C] = ['a', 'b', 'c'].map((c) => `${HASH_TYPE}:${c.repeat(64)}`);

describe('claim form', () => {
  it('reads one replacement in each line', () => {
    expect(parsePairLines(`\n ${C}=${A} \n\n`)).toEqual([{ old: C, new: A }]);
    expect(() => parsePairLines(A)).toThrow();
  });

  it('keeps the direction of a subset and the polarity', () => {
    const plan = claimPlanOf({ type: 'descriptor-subset', firstId: B, secondId: A, positive: false });
    expect(utf8Text(plan.object)).toBe(`${B},${A}`);
    expect(plan.positive).toBe(false);
  });

  it('demo mode lists what it publishes and refuses what live mode refuses', async () => {
    const claim = { type: 'descriptor-synonym' as const, firstId: B, secondId: A };
    await mockDb.createDescriptorClaim({ ...claim, positive: true });
    await mockDb.createDescriptorClaim({ ...claim, positive: false });
    const [found] = await mockDb.loadDescriptorClaims(A);
    expect(found).toMatchObject({ firstId: A, secondId: B, positiveAmount: 1, negativeAmount: 1 });
    expect(await mockDb.loadDescriptorClaims(C)).toEqual([]);
    await expect(mockDb.createDescriptorClaim({ ...claim, secondId: B, positive: true })).rejects.toThrow(/different/);
  });
});
