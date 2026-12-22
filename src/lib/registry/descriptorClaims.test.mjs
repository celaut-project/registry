/** Claims of synonym and of subset: the builders, the form of the object, and the reader. */
import { describe, it, expect, afterEach } from 'vitest';
import { SColl, SByte, SBool, SPair } from '@fleet-sdk/serializer';
import { hex } from '@fleet-sdk/crypto';
import {
  HASH_TYPE,
  TYPE,
  OPINION_TYPES,
  REPUTATION_ERGO_TREE,
  buildSynonymOpinion,
  buildSubsetOpinion,
  buildGenericOpinion,
  parseClaimObject,
  parseClaimDerivation,
  loadDescriptorClaims,
  utf8Bytes,
  utf8Text
} from './core.mjs';

const idOf = (c, type = HASH_TYPE) => `${type}:${c.repeat(64)}`;
const A = idOf('a');
const B = idOf('b');
const C = idOf('c');
const OTHER_TYPE = idOf('d', '1'.repeat(64));
const pairOf = (plan) => utf8Text(plan.object);

describe('the builders', () => {
  it('a synonym sorts the two ids', () => {
    const plan = buildSynonymOpinion({ ids: [B, A] });
    expect(pairOf(plan)).toBe(`${A},${B}`);
    expect(plan.content).toHaveLength(0);
    expect(plan.r4).toBe(OPINION_TYPES[TYPE.DESCRIPTOR_SYNONYM].r4Hex);
  });

  it('a subset keeps the order', () => {
    expect(pairOf(buildSubsetOpinion({ subsetId: B, wholeId: A }))).toBe(`${B},${A}`);
  });

  it('a negative opinion keeps the object', () => {
    const plan = buildSynonymOpinion({ ids: [A, B] }, { positive: false });
    expect(plan.positive).toBe(false);
    expect(pairOf(plan)).toBe(`${A},${B}`);
  });

  it('a derivation is written with its lines sorted, and read back', () => {
    const pairs = [{ old: C, new: A }, { old: B, new: A }];
    const plan = buildSynonymOpinion({ ids: [A, B], derivation: { from: B, pairs } });
    expect(utf8Text(plan.content)).toBe(`from=${B}\n${B}=${A}\n${C}=${A}`);
    expect(parseClaimDerivation(plan.content, { firstId: A, secondId: B })).toEqual({
      from: B,
      pairs: [pairs[1], pairs[0]]
    });
  });

  it('refuses a pair that breaks the rule', () => {
    expect(() => buildSynonymOpinion({ ids: [A, A] })).toThrow(/different/);
    expect(() => buildSynonymOpinion({ ids: [A, OTHER_TYPE] })).toThrow(/hash type/);
    expect(() => buildSynonymOpinion({ ids: [A] })).toThrow();
    expect(() => buildSubsetOpinion({ subsetId: A, wholeId: A.toUpperCase() })).toThrow();
    expect(() => buildSubsetOpinion({ subsetId: A, wholeId: 'ab:cd' })).toThrow();
  });

  it('refuses a derivation that is not of the pair', () => {
    const bad = (derivation) => () => buildSynonymOpinion({ ids: [A, B], derivation });
    expect(bad({ from: C, pairs: [] })).toThrow();
    expect(bad({ from: A, pairs: [{ old: C, new: A }, { old: C, new: B }] })).toThrow();
    expect(bad({ from: A, pairs: [{ old: OTHER_TYPE, new: B }] })).toThrow();
  });

  it('the generic opinion checks the object and the content', () => {
    const make = (type, object, content = '') => () => buildGenericOpinion({ type, object, content });
    expect(make(TYPE.DESCRIPTOR_SYNONYM, `${A},${B}`)).not.toThrow();
    expect(make(TYPE.DESCRIPTOR_SUBSET, `${B},${A}`)).not.toThrow();
    expect(make(TYPE.DESCRIPTOR_SYNONYM, `${B},${A}`)).toThrow(/sorted/);
    expect(make(TYPE.DESCRIPTOR_SYNONYM, `${A}, ${B}`)).toThrow();
    expect(make(TYPE.DESCRIPTOR_SYNONYM, `${A},${B},${C}`)).toThrow(/comma/);
    expect(make(TYPE.DESCRIPTOR_SUBSET, `${A},${B}`, `from=${A}`)).toThrow(/empty/);
    expect(make(TYPE.DESCRIPTOR_SYNONYM, `${A},${B}`, 'because')).toThrow(/derivation/);
  });

  it('parseClaimObject gives undefined for bytes that are not a pair', () => {
    expect(parseClaimObject(new Uint8Array([0xff]), TYPE.DESCRIPTOR_SYNONYM)).toBeUndefined();
    expect(parseClaimObject(utf8Bytes(`${A},${B}\n`), TYPE.DESCRIPTOR_SYNONYM)).toBeUndefined();
  });
});

describe('loadDescriptorClaims', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const coll = (bytes) => ({ serializedValue: SColl(SByte, bytes).toHex() });
  const box = (type, object, { positive = true, amount = 1, boxId = 'e'.repeat(64), content = '' } = {}) => ({
    boxId,
    ergoTree: REPUTATION_ERGO_TREE,
    assets: [{ tokenId: 'b'.repeat(64), amount }],
    additionalRegisters: {
      R4: coll(hex.decode(OPINION_TYPES[type].r4Hex)),
      R5: coll(utf8Bytes(object)),
      R6: { serializedValue: SPair(SBool(false), SPair(SBool(false), SBool(false))).toHex() },
      R7: coll(new Uint8Array([1])),
      R8: { serializedValue: SBool(positive).toHex() },
      R9: coll(utf8Bytes(content))
    }
  });
  /** An Explorer that answers a search by R4 with the boxes of that type. */
  const serve = (boxes) => {
    globalThis.fetch = async (url, init) => {
      const { registers } = JSON.parse(init.body);
      const offset = Number(new URL(url).searchParams.get('offset'));
      const limit = Number(new URL(url).searchParams.get('limit'));
      const found = boxes.filter((b) => b.additionalRegisters.R4.serializedValue === coll(hex.decode(registers.R4)).serializedValue);
      return { ok: true, json: async () => ({ items: found.slice(offset, offset + limit) }) };
    };
  };
  const { DESCRIPTOR_SYNONYM: SYN, DESCRIPTOR_SUBSET: SUB } = TYPE;

  it('finds the claims that name an id in one of the two positions', async () => {
    serve([box(SYN, `${A},${B}`), box(SUB, `${C},${A}`), box(SUB, `${B},${C}`)]);
    const claims = await loadDescriptorClaims(A, 'http://x');
    expect(claims.map((c) => [c.type, c.firstId, c.secondId])).toEqual([
      [SYN, A, B],
      [SUB, C, A]
    ]);
    expect(await loadDescriptorClaims(undefined, 'http://x')).toHaveLength(3);
    expect(await loadDescriptorClaims('not-an-id', 'http://x')).toEqual([]);
  });

  it('keeps positive and negative opinions, also a claim with only negative ones', async () => {
    serve([
      box(SYN, `${A},${B}`, { amount: 5 }),
      box(SYN, `${A},${B}`, { amount: 8, positive: false }),
      box(SUB, `${A},${C}`, { positive: false })
    ]);
    const [synonym, subset] = await loadDescriptorClaims(A, 'http://x');
    expect(synonym).toMatchObject({ weight: -3, positiveAmount: 5, negativeAmount: 8 });
    expect(synonym.opinions.map((o) => o.positive)).toEqual([true, false]);
    expect(subset).toMatchObject({ type: SUB, weight: -1, positiveAmount: 0 });
  });

  it('gives the derivation of a synonym, and drops an object that breaks the rule', async () => {
    serve([box(SYN, `${A},${B}`, { content: `from=${A}\n${C}=${B}` }), box(SYN, `${B},${A}`)]);
    const claims = await loadDescriptorClaims(undefined, 'http://x');
    expect(claims).toHaveLength(1);
    expect(claims[0].opinions[0].derivation).toEqual({ from: A, pairs: [{ old: C, new: B }] });
  });

  it('reads more than one page', async () => {
    serve(Array.from({ length: 150 }, () => box(SUB, `${A},${B}`)));
    const [claim] = await loadDescriptorClaims(A, 'http://x');
    expect(claim.opinions).toHaveLength(150);
  });
});
