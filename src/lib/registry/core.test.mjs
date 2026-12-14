import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { blake2b256, hex } from '@fleet-sdk/crypto';
import { SBool, SColl, SByte } from '@fleet-sdk/serializer';
import {
  TYPE,
  OPINION_TYPES,
  REPUTATION_ERGO_TREE,
  REPUTATION_TREE_HASH,
  HASH_TYPE,
  r4Of,
  opinionRegisters,
  parseOpinionBox,
  resolveContent,
  setContentResolver,
  canonicalize,
  canonicalJson,
  parseCanonicalJson,
  parseStrictJson,
  objectiveIdOf,
  idOfBytes,
  idToBytes,
  idFromBytes,
  idToHex,
  idFromHex,
  isId,
  objectOfId,
  opinionIdOf,
  MAX_INLINE_CONTENT_BYTES,
  utf8Bytes,
  applyObjectiveInheritance,
  collectExtended,
  collectExtenders,
  loadObjectives,
  loadObjectiveTree,
  loadBenchmarks,
  loadBenchmarkCoverages,
  loadResults,
  loadNetworkDefinition,
  loadTrustFrameworks,
  buildObjectiveOpinion,
  buildBenchmarkOpinion,
  buildResultOpinion,
  buildCoverageOpinion,
  buildNetworkDefinitionOpinion,
  buildServiceDataOpinion,
  buildGenericOpinion,
  buildTrustFrameworkOpinion,
  buildServiceMetadataOpinion,
  parseObjectiveContent,
  parseBenchmarkContent,
  parseResultContent,
  parseServiceIdContent,
  parseTrustFrameworkContent,
  parseNetworkDefinitionContent,
  parseServiceMetadataContent,
  selectMode
} from './core.mjs';
import { opinionId, MAX_INLINE_CONTENT_BYTES as LIBRARY_MAX_INLINE } from 'sigma-reputation-system/node';

const TOKEN = 'e'.repeat(64);
const OWNER = new Uint8Array([0x00, 0x08, 0xcd]);
const SVC = (c) => `${HASH_TYPE}:${c.repeat(64)}`;
const text = (bytes) => new TextDecoder().decode(bytes);
let boxCounter = 0;

/** An Explorer box of the new contract for a build*Opinion plan. */
function boxOf(plan, { token = TOKEN, amount = 1, r6 } = {}) {
  boxCounter += 1;
  const regs = opinionRegisters({
    r4: plan.r4,
    object: plan.object,
    locked: plan.locked,
    mode: plan.mode,
    ownerPropositionBytes: OWNER,
    positive: plan.positive,
    r9: plan.r9
  });
  if (r6) regs.R6 = r6;
  return {
    boxId: boxCounter.toString(16).padStart(64, '0'),
    ergoTree: REPUTATION_ERGO_TREE,
    creationHeight: 1000 + boxCounter,
    assets: [{ tokenId: token, amount }],
    additionalRegisters: Object.fromEntries(Object.entries(regs).map(([k, v]) => [k, { serializedValue: v }]))
  };
}

// ── no network ──────────────────────────────────────────────────────────────

describe('canonical JSON (RFC 8785)', () => {
  it('sorts members and has no white space', () => {
    expect(text(canonicalJson({ b: 1, a: [true, null, 'x'] }))).toBe('{"a":[true,null,"x"],"b":1}');
  });
  it('gives the example of section 3.2.2 and appendix B of the RFC', () => {
    const input = JSON.parse(
      '{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],' +
        '"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/","literals":[null,true,false]}'
    );
    expect(canonicalize(input)).toBe(
      '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
        '"string":"\u20ac$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}'
    );
  });
  it('sorts the names by their UTF-16 code units (section 3.2.3 of the RFC)', () => {
    const input = {
      '\u20ac': 'Euro Sign',
      '\r': 'Carriage Return',
      '\ufb33': 'Hebrew Letter Dalet With Dagesh',
      '1': 'One',
      '\u{1F600}': 'Emoji: Grinning Face',
      '\u0080': 'Control',
      '\u00f6': 'Latin Small Letter O With Diaeresis'
    };
    const order = ['\r', '1', '\u0080', '\u00f6', '\u20ac', '\u{1F600}', '\ufb33'];
    // The text, not JSON.parse: an object puts a name that is an integer first.
    expect(canonicalize(input)).toBe(`{${order.map((k) => `${JSON.stringify(k)}:${JSON.stringify(input[k])}`).join(',')}}`);
  });
  it('writes the numbers as ECMAScript does, and refuses a number that is not finite', () => {
    expect(canonicalize([0, -0, 1e21, 123456789012345680000, 0.1, -5])).toBe('[0,0,1e+21,123456789012345680000,0.1,-5]');
    expect(() => canonicalize(NaN)).toThrow(/finite/);
    expect(() => canonicalize(1n)).toThrow(/bigint/);
  });
  it('leaves out a member whose value is undefined', () => {
    expect(canonicalize({ a: undefined, b: 1 })).toBe('{"b":1}');
  });
  it('a reader accepts only the canonical form', () => {
    const ok = (s) => parseCanonicalJson(utf8Bytes(s));
    expect(ok('{"a":[1,2],"b":"x"}')).toBeTruthy();
    expect(ok('{"b":1,"a":2}')).toBeUndefined(); // order
    expect(ok('{"a": 1}')).toBeUndefined(); // white space
    expect(ok('{"a":1.0}')).toBeUndefined(); // a number in another form
    expect(ok('{"a":1e3}')).toBeUndefined();
    expect(ok('{"a":-0}')).toBeUndefined();
    expect(ok('{"a":"\\u0041"}')).toBeUndefined(); // an escape that the canonical form does not use
    expect(ok('{"a":"\\/"}')).toBeUndefined();
    expect(ok('{"a":"\\u000F"}')).toBeUndefined(); // upper case in an escape
    expect(ok('{"a":"\\u000f"}')).toBeTruthy();
    expect(ok('{"a":1,"a":2}')).toBeUndefined(); // a name two times
    expect(ok('{"a":"\\ud800"}')).toBeUndefined(); // a lone surrogate
    expect(ok('{"a":9007199254740993}')).toBeUndefined(); // not exact in a double
    expect(ok('{} ')).toBeUndefined();
    expect(parseCanonicalJson(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]))).toBeUndefined(); // a byte order mark
    expect(parseCanonicalJson(new Uint8Array([0x7b, 0xff, 0x7d]))).toBeUndefined(); // not UTF-8
    expect(parseCanonicalJson(undefined)).toBeUndefined();
  });
});

describe('strict JSON', () => {
  it('refuses a member two times, a lone surrogate and extra bytes', () => {
    expect(() => parseStrictJson('{"a":1,"a":2}')).toThrow(/two times/);
    expect(() => parseStrictJson('"\\ud800"')).toThrow(/surrogate/);
    expect(() => parseStrictJson('{} x')).toThrow(/extra/);
    expect(parseStrictJson('"\\ud83d\\ude00"')).toBe('\u{1F600}');
  });
  it('keeps the text of a number', () => {
    expect(parseStrictJson('[1.10]')[0].raw).toBe('1.10');
  });
});

describe('ids and bytes', () => {
  it('an id is Hash.type then Hash.value, with the same length', () => {
    const id = SVC('1');
    expect(idToBytes(id)).toHaveLength(64);
    expect(idFromBytes(idToBytes(id))).toBe(id);
    expect(idToHex(id)).toBe(`${HASH_TYPE}${'1'.repeat(64)}`);
    expect(idFromHex(idToHex(id))).toBe(id);
    expect(isId(`${HASH_TYPE}:${'1'.repeat(62)}`)).toBe(false);
    expect(isId(`${HASH_TYPE}:${'A'.repeat(64)}`)).toBe(false);
    expect(isId('ab:cd')).toBe(true); // a hash of one byte
    expect(idFromBytes(new Uint8Array(3))).toBeUndefined();
    expect(idFromBytes(new Uint8Array())).toBeUndefined();
    expect(() => idToBytes('abc')).toThrow(/Not an id/);
    expect(idFromHex('ab')).toBeUndefined();
    expect(idFromHex('abcd')).toBe('ab:cd');
  });
  it('the object of an objective is the 32 bytes of the digest of its formal', () => {
    expect(objectOfId(objectiveIdOf('f=1'))).toEqual(blake2b256(utf8Bytes('f=1')));
    expect(() => objectOfId(SVC('1').replace(HASH_TYPE, 'ab'.repeat(32)))).toThrow(/blake2b/);
  });
  it('the id of an opinion is the digest of its content, as in sigma-reputation-system', () => {
    const content = utf8Bytes('{"a":1}');
    expect(opinionIdOf(content)).toBe(`${HASH_TYPE}:${hex.encode(opinionId(content))}`);
    expect(MAX_INLINE_CONTENT_BYTES).toBe(LIBRARY_MAX_INLINE);
  });
});

describe('parseOpinionBox', () => {
  const plan = buildServiceMetadataOpinion({ serviceId: SVC('1'), content: { name: 'n', description: 'd', tags: [] } });

  it('reads the new layout: R4 digest, exact R5, R6 (locked, (object_digest, content_digest))', () => {
    const op = parseOpinionBox(boxOf(plan, { amount: 7 }));
    expect(op.type).toBe(TYPE.SERVICE_METADATA);
    expect(op.objectHex).toBe(idToHex(SVC('1')));
    expect(op.locked).toBe(true);
    expect(op.mode).toBe('inline');
    expect(op.amount).toBe(7);
    expect(op.profileId ?? op.tokenId).toBe(TOKEN);
  });
  it('skips a box whose R6 is one Boolean (the old contract)', () => {
    expect(parseOpinionBox(boxOf(plan, { r6: SBool(true).toHex() }))).toBeUndefined();
  });
  it('skips a reserve box (R5 = the proof token id)', () => {
    const reserve = boxOf({ ...plan, object: hex.decode(TOKEN) });
    expect(parseOpinionBox(reserve)).toBeUndefined();
  });
  it('skips an R9 of more than 4096 bytes', () => {
    expect(parseOpinionBox(boxOf({ ...plan, r9: new Uint8Array(4097) }))).toBeUndefined();
  });
  it('skips an unknown R4, another ErgoTree and a token amount of 0', () => {
    expect(parseOpinionBox(boxOf({ ...plan, r4: 'ab'.repeat(32) }))).toBeUndefined();
    expect(parseOpinionBox({ ...boxOf(plan), ergoTree: '0008cd' })).toBeUndefined();
    expect(parseOpinionBox(boxOf(plan, { amount: 0 }))).toBeUndefined();
  });
  it('mode id: the content is accepted only if its digest is R9', async () => {
    const content = utf8Bytes('{"description":"","name":"x","tags":[]}');
    const idPlan = { ...plan, mode: 'id', r9: blake2b256(content) };
    const good = parseOpinionBox(boxOf(idPlan));
    expect(good.mode).toBe('id');
    expect(good.content).toBeUndefined();
    expect(await resolveContent(good, async () => content)).toEqual(content);
    const bad = parseOpinionBox(boxOf(idPlan));
    expect(await resolveContent(bad, async () => utf8Bytes('other'))).toBeUndefined();
    expect(bad.content).toBeUndefined();
  });
  it('mode id with an R9 that is not 32 bytes is skipped', () => {
    expect(parseOpinionBox(boxOf({ ...plan, mode: 'id', r9: new Uint8Array(31) }))).toBeUndefined();
  });
});

describe('builders and codecs', () => {
  const FORMAL = { actions: { a: 'A' }, peer_discovery: 'static', protocol: 'grpc' };

  it('objective: R5 = the 32 bytes of the digest of the formal, R4 = the digest of the objective formal', () => {
    const p = buildObjectiveOpinion({ name: 'N', prose: 'P', formal: 'f=1', extends: [objectiveIdOf('b'), objectiveIdOf('a')], tags: ['y', 'x', 'x'] });
    expect(p.r4).toBe(OPINION_TYPES.objective.r4Hex);
    expect(p.object).toEqual(blake2b256(utf8Bytes('f=1')));
    expect(p.id).toBe(objectiveIdOf('f=1'));
    const c = JSON.parse(text(p.content));
    expect(Object.keys(c)).toEqual(['domain', 'extends', 'formal', 'name', 'prose', 'source', 'tags']);
    expect(c.extends).toEqual([objectiveIdOf('a'), objectiveIdOf('b')].map((i) => i.slice(HASH_TYPE.length + 1)).sort());
    expect(c.tags).toEqual(['x', 'y']);
    expect(p.mode).toBe('inline');
    expect(p.contentMode).toBe('auto');
    const back = parseObjectiveContent(p.content, hex.encode(p.object));
    expect(back.extends).toEqual([objectiveIdOf('a'), objectiveIdOf('b')].sort());
    expect(back.source).toBeNull();
    expect(() => buildObjectiveOpinion({ name: 'N', prose: 'P', formal: '' })).toThrow(/formal/);
    expect(() => buildObjectiveOpinion({ name: 'N', prose: 'P', formal: 'f', extends: ['ab:cd'] })).toThrow(/objective id/);
  });
  it('objective: the formal must give the object, and the content must be canonical and sorted', () => {
    const p = buildObjectiveOpinion({ name: 'N', prose: 'P', formal: 'f=1' });
    expect(parseObjectiveContent(p.content, hex.encode(objectOfId(objectiveIdOf('f=2'))))).toBeUndefined();
    const base = { domain: '', extends: [], formal: 'f', name: 'n', prose: '', source: null, tags: [] };
    const read = (o) => parseObjectiveContent(canonicalJson(o));
    expect(read(base)).toBeTruthy();
    expect(read({ ...base, tags: ['b', 'a'] })).toBeUndefined();
    expect(read({ ...base, tags: ['a', 'a'] })).toBeUndefined();
    expect(read({ ...base, extends: ['AB'.repeat(32)] })).toBeUndefined();
    expect(read({ ...base, extends: ['ab'.repeat(31)] })).toBeUndefined();
    expect(read({ ...base, source: 'abc' })).toBeUndefined();
    expect(read({ ...base, source: 'ab' })).toBeUndefined(); // one byte cannot be a Hash
    expect(read({ ...base, source: 'abcd' }).source).toBe('ab:cd');
    expect(read({ ...base, formal: '' })).toBeUndefined();
    expect(read({ ...base, extra: 1 })).toBeUndefined();
    expect(parseObjectiveContent(utf8Bytes(JSON.stringify(base, null, 1)))).toBeUndefined();
  });
  it('an objective of more than 2048 bytes goes in mode id, and a forced mode is kept', () => {
    const big = buildObjectiveOpinion({ name: 'N', prose: 'x'.repeat(3000), formal: 'f' });
    expect(big.mode).toBe('id');
    expect(big.contentMode).toBe('auto');
    expect(hex.encode(big.r9)).toBe(hex.encode(blake2b256(big.content)));
    const forced = buildObjectiveOpinion({ name: 'N', prose: '', formal: 'f' }, { mode: 'id' });
    expect(forced.mode).toBe('id');
    expect(() => buildObjectiveOpinion({ name: 'N', prose: 'x'.repeat(4000), formal: 'f' }, { mode: 'inline' })).toThrow(/mode inline/);
    expect(() => buildObjectiveOpinion({ name: 'N', prose: '', formal: 'f' }, { mode: 'zzz' })).toThrow(/mode must be/);
    expect(selectMode(new Uint8Array(10))).toBe('inline');
    expect(selectMode(new Uint8Array(2048))).toBe('inline');
    expect(selectMode(new Uint8Array(2049))).toBe('id');
    expect(selectMode(new Uint8Array(2049), 'inline')).toBe('inline');
    expect(selectMode(new Uint8Array(1), 'id')).toBe('id');
  });
  it('coverage and runner are two types; the content is the bytes Hash.type then Hash.value', () => {
    const obj = objectiveIdOf('f');
    const cov = buildCoverageOpinion({ objectiveId: obj, serviceId: SVC('1') });
    expect(cov.type).toBe(TYPE.COVERAGE);
    expect(cov.object).toEqual(objectOfId(obj));
    expect(cov.content).toEqual(idToBytes(SVC('1')));
    expect(cov.content).toHaveLength(64);
    expect(parseServiceIdContent(cov.content)).toBe(SVC('1'));
    const run = buildCoverageOpinion({ benchmarkId: SVC('c'), serviceId: SVC('1') });
    expect(run.type).toBe(TYPE.RUNNER);
    expect(run.object).toEqual(hex.decode('c'.repeat(64)));
    expect(buildCoverageOpinion({ benchmarkId: SVC('c'), serviceId: `ab:cd` }).content).toEqual(new Uint8Array([0xab, 0xcd]));
    expect(() => buildCoverageOpinion({ objectiveId: obj, serviceId: 'abc' })).toThrow(/service id/);
    expect(parseServiceIdContent(new Uint8Array(3))).toBeUndefined();
  });
  it('a benchmark is always in mode id, its id is the digest of its content, and each item has a unit', () => {
    const input = {
      objectiveId: objectiveIdOf('f'),
      name: 'b',
      caseDescriptors: [{ name: 'size', description: 'd', unit: 'byte' }],
      performanceMetrics: [{ name: 'time', description: 'd', unit: 'microsecond', higherIsBetter: false }]
    };
    const p = buildBenchmarkOpinion(input);
    expect(p.mode).toBe('id');
    expect(p.contentMode).toBe('id');
    expect(p.id).toBe(opinionIdOf(p.content));
    expect(p.object).toEqual(objectOfId(objectiveIdOf('f')));
    expect(JSON.parse(text(p.content)).objective).toBe(hex.encode(p.object));
    const back = parseBenchmarkContent(p.content, hex.encode(p.object));
    expect(back.objectiveId).toBe(objectiveIdOf('f'));
    expect(back.caseDescriptors).toEqual([{ name: 'size', description: 'd', unit: 'byte' }]);
    expect(back.performanceMetrics).toEqual([{ name: 'time', description: 'd', unit: 'microsecond', higherIsBetter: false }]);
    expect(parseBenchmarkContent(p.content, hex.encode(objectOfId(objectiveIdOf('g'))))).toBeUndefined();
    expect(() => buildBenchmarkOpinion(input, { mode: 'inline' })).toThrow(/always in mode id/);
    expect(() => buildBenchmarkOpinion({ ...input, caseDescriptors: [{ name: 'size' }] })).toThrow(/unit/);
    expect(() => buildBenchmarkOpinion({ ...input, performanceMetrics: [{ name: 'time', unit: '' }] })).toThrow(/unit/);
  });
  it('a result is always in mode id, with integer values; R9 = the digest', () => {
    const p = buildResultOpinion({
      benchmarkId: SVC('c'),
      serviceId: SVC('1'),
      data: [{ caseMeta: [1, 2], metricsValues: [3] }],
      notes: '',
      timestamp: 1
    });
    expect(p.mode).toBe('id');
    expect(hex.encode(p.r9)).toBe(hex.encode(blake2b256(p.content)));
    expect(p.id).toBe(idOfBytes(p.content));
    expect(p.object).toEqual(hex.decode('c'.repeat(64)));
    const c = JSON.parse(text(p.content));
    expect(c.benchmark).toBe('c'.repeat(64));
    expect(c.service).toBe(idToHex(SVC('1')));
    const bad = (data) => () => buildResultOpinion({ benchmarkId: SVC('c'), serviceId: SVC('1'), data, timestamp: 1 });
    expect(bad([{ caseMeta: [1.5], metricsValues: [] }])).toThrow(/integer/);
    expect(bad([{ caseMeta: [], metricsValues: [2 ** 53] }])).toThrow(/integer/);
    expect(bad([{ caseMeta: [], metricsValues: [-(2 ** 53 - 1)] }])).not.toThrow();
    expect(() => buildResultOpinion({ benchmarkId: SVC('c'), serviceId: SVC('1'), data: [], timestamp: 1.5 })).toThrow(/timestamp/);
    expect(() => buildResultOpinion({ benchmarkId: SVC('c'), serviceId: SVC('1'), data: [], timestamp: 1 }, { mode: 'inline' })).toThrow(/always in mode id/);
  });
  it('result: the benchmark member is the object, and a case whose lengths do not match is dropped', () => {
    const p = buildResultOpinion({
      benchmarkId: SVC('c'),
      serviceId: SVC('1'),
      data: [{ caseMeta: [1], metricsValues: [2] }, { caseMeta: [1, 2], metricsValues: [2] }],
      timestamp: 5
    });
    const c = parseResultContent(p.content, hex.encode(p.object), { caseDescriptors: [{}], performanceMetrics: [{}] });
    expect(c.data).toEqual([{ caseMeta: [1], metricsValues: [2] }]);
    expect(c.serviceId).toBe(SVC('1'));
    expect(c.benchmarkId).toBe(SVC('c'));
    expect(parseResultContent(p.content, 'dd'.repeat(32))).toBeUndefined();
    expect(parseResultContent(p.content).data).toHaveLength(2);
  });
  it('result: a reader refuses a float, a number out of the safe range and a negative time', () => {
    const base = { benchmark: 'c'.repeat(64), data: [{ case_meta: [1], metrics_values: [2] }], notes: '', service: idToHex(SVC('1')), source: null, timestamp: 1 };
    const read = (o) => parseResultContent(utf8Bytes(canonicalize(o)));
    expect(read(base)).toBeTruthy();
    expect(read({ ...base, data: [{ case_meta: [1.5], metrics_values: [2] }] })).toBeUndefined();
    expect(read({ ...base, data: [{ case_meta: [1], metrics_values: [2 ** 53] }] })).toBeUndefined();
    expect(read({ ...base, data: [{ case_meta: [1], metrics_values: [-(2 ** 53 - 1)] }] })).toBeTruthy();
    expect(read({ ...base, timestamp: -1 })).toBeUndefined();
    expect(read({ ...base, service: 'abc' })).toBeUndefined();
    expect(read({ ...base, benchmark: 'c'.repeat(62) })).toBeUndefined();
    expect(read({ ...base, source: 'zz' })).toBeUndefined();
  });
  it('network definition: the formal is an object, and R5 is the digest of its canonical bytes', () => {
    const p = buildNetworkDefinitionOpinion({ name: 'n', prose: 'p', formal: { protocol: 'grpc', peer_discovery: 'static', actions: { a: 'A' } } });
    expect(p.type).toBe(TYPE.NETWORK_DEFINITION);
    expect(p.object).toEqual(blake2b256(utf8Bytes('{"actions":{"a":"A"},"peer_discovery":"static","protocol":"grpc"}')));
    expect(p.id).toBe(idOfBytes(utf8Bytes('{"actions":{"a":"A"},"peer_discovery":"static","protocol":"grpc"}')));
    expect(JSON.parse(text(p.content)).formal).toEqual(FORMAL);
    expect(parseNetworkDefinitionContent(p.content, hex.encode(p.object)).name).toBe('n');
    expect(parseNetworkDefinitionContent(p.content, 'dd'.repeat(32))).toBeUndefined();
    expect(() => buildNetworkDefinitionOpinion({ name: 'n', prose: 'p', formal: {} })).toThrow(/formal of a network/);
    expect(() => buildNetworkDefinitionOpinion({ name: 'n', prose: 'p', formal: JSON.stringify(FORMAL) })).toThrow(/formal of a network/);
    expect(() => buildNetworkDefinitionOpinion({ name: 'n', prose: 'p', formal: { ...FORMAL, actions: {} } })).toThrow();
  });
  it('trust framework: sorted by name, one item for each action of the network', () => {
    const def = buildNetworkDefinitionOpinion({ name: 'n', prose: '', formal: { actions: { a: 'A', b: 'B' }, peer_discovery: 'x', protocol: 'y' } });
    const tf = buildTrustFrameworkOpinion({
      networkId: def.id,
      networkFormal: { actions: { a: 'A', b: 'B' }, peer_discovery: 'x', protocol: 'y' },
      actions: [{ name: 'b', trust: 1, access: 2 }, { name: 'a', trust: 3, access: 1 }]
    });
    expect(text(tf.content)).toBe('{"actions":[{"access":1,"name":"a","trust":3},{"access":2,"name":"b","trust":1}]}');
    expect(tf.object).toEqual(def.object);
    expect(tf.id).toBe(opinionIdOf(tf.content));
    const formal = { actions: { a: 'A' }, peer_discovery: 'x', protocol: 'y' };
    expect(() => buildTrustFrameworkOpinion({ networkId: def.id, networkFormal: formal, actions: [{ name: 'b', trust: 1, access: 2 }] })).toThrow();
    expect(() => buildTrustFrameworkOpinion({ networkId: def.id, actions: [{ name: 'a', trust: 4, access: 2 }] })).toThrow();
    expect(() => buildTrustFrameworkOpinion({ networkId: def.id, actions: [{ name: 'a', trust: 1, access: 2 }, { name: 'a', trust: 1, access: 2 }] })).toThrow();
    // A reader refuses an out-of-order list, a float and a level out of range.
    expect(parseTrustFrameworkContent(utf8Bytes('{"actions":[{"access":2,"name":"b","trust":1},{"access":1,"name":"a","trust":3}]}'))).toBeUndefined();
    expect(parseTrustFrameworkContent(utf8Bytes('{"actions":[{"access":2.0,"name":"b","trust":1}]}'))).toBeUndefined();
    expect(parseTrustFrameworkContent(utf8Bytes('{"actions":[{"access":3,"name":"b","trust":1}]}'))).toBeUndefined();
    expect(parseTrustFrameworkContent(tf.content, formal)).toBeUndefined();
  });
  it('service metadata and service data: the object is the bytes of the service id', () => {
    const md = buildServiceMetadataOpinion({ serviceId: SVC('1'), content: { name: 'n', description: 'd', tags: ['b', 'a'] } });
    expect(md.object).toEqual(idToBytes(SVC('1')));
    expect(text(md.content)).toBe('{"description":"d","name":"n","tags":["a","b"]}');
    expect(parseServiceMetadataContent(md.content).tags).toEqual(['a', 'b']);
    expect(parseServiceMetadataContent(utf8Bytes('{"description":"d","name":"n","tags":["b","a"]}'))).toBeUndefined();
    const sd = buildServiceDataOpinion({ serviceId: SVC('1'), contentHex: '0a0b' });
    expect(sd.object).toEqual(idToBytes(SVC('1')));
    expect(sd.content).toEqual(new Uint8Array([10, 11]));
    expect(() => buildServiceDataOpinion({ serviceId: SVC('1'), contentHex: '' })).toThrow(/contentHex/);
  });
  it('a generic opinion takes bytes, text or base 16', () => {
    const o = new Uint8Array([1, 2]);
    const c = new Uint8Array([3]);
    expect(buildGenericOpinion({ type: TYPE.COVERAGE, object: o, content: c }).object).toEqual(o);
    expect(buildGenericOpinion({ type: TYPE.COVERAGE, object: '0102', content: '03', hex: true }).content).toEqual(c);
    expect(buildGenericOpinion({ type: TYPE.COVERAGE, object: 'ab', content: 'cd' }).object).toEqual(utf8Bytes('ab'));
    expect(() => buildGenericOpinion({ type: TYPE.COVERAGE, object: 'zz', content: '', hex: true })).toThrow(/base 16/);
    expect(() => buildGenericOpinion({ type: 'nope', object: '', content: '' })).toThrow(/Unknown/);
  });
});

// ── applyObjectiveInheritance / collectExtended (no network) ────────────────────

const objective = (id, ext = [], coverages = [], benchmarks = []) => ({ id, name: id, tags: [], extends: ext, coverages, benchmarks });
const cov = (boxId, serviceId) => ({ boxId, serviceId, profileId: 'p' });
const bench = (id, results = []) => ({ id, name: id, results });

describe('collectExtended', () => {
  it('follows the chain, nearest first, once each, and not the objective itself', () => {
    const objectives = [objective('a', ['b', 'x']), objective('b', ['c']), objective('c', ['a', 'b'])];
    expect(collectExtended(objectives, 'a').map((s) => s.id)).toEqual(['b', 'c']);
  });
  it('is empty for an unknown objective', () => {
    expect(collectExtended([objective('a')], 'zzz')).toEqual([]);
  });
  it('collectExtenders is the other direction', () => {
    const objectives = [objective('gen', ['dock']), objective('dock'), objective('other', ['dock'])];
    expect(collectExtenders(objectives, 'dock').map((s) => s.id)).toEqual(['gen', 'other']);
  });
});

describe('applyObjectiveInheritance', () => {
  it('gives the extender the coverages and benchmarks of the extended objective, marked', () => {
    const [gen, dock] = applyObjectiveInheritance([
      objective('gen', ['dock'], [cov('g1', 'sg')]),
      objective('dock', [], [cov('d1', 'sd')], [bench('bd', [{ id: 'r' }])])
    ]);
    expect(gen.coverages.map((c) => [c.boxId, c.inheritedFrom])).toEqual([
      ['g1', undefined],
      ['d1', 'dock']
    ]);
    expect(gen.benchmarks.map((b) => [b.id, b.inheritedFrom])).toEqual([['bd', 'dock']]);
    expect(gen.resultCount).toBe(1);
    expect(dock.coverages.map((c) => c.boxId)).toEqual(['d1']);
  });
  it('survives a cycle and is idempotent', () => {
    const input = [objective('a', ['b'], [cov('a1', 's1')]), objective('b', ['a'], [cov('b1', 's2')])];
    const once = applyObjectiveInheritance(input);
    expect(once[0].coverages.map((c) => c.boxId).sort()).toEqual(['a1', 'b1']);
    expect(applyObjectiveInheritance(once)[0].coverages.map((c) => c.boxId).sort()).toEqual(['a1', 'b1']);
  });
});

// ── against a fake Explorer ──────────────────────────────────────────────────────

const GEN_FORMAL = 'objective=general';
const DOCK_FORMAL = 'objective=dockerfile';
const GEN = objectiveIdOf(GEN_FORMAL);
const DOCK = objectiveIdOf(DOCK_FORMAL);
const SVC_D = SVC('1');
const SVC_RUN = SVC('2');

const genPlan = buildObjectiveOpinion({ name: 'general', prose: '', formal: GEN_FORMAL, extends: [DOCK] });
const dockPlan = buildObjectiveOpinion({ name: 'dockerfile', prose: '', formal: DOCK_FORMAL });
const dockHeavy = buildObjectiveOpinion({ name: 'dockerfile (heavy)', prose: '', formal: DOCK_FORMAL });
const benchPlan = buildBenchmarkOpinion({
  objectiveId: DOCK,
  name: 'refs',
  caseDescriptors: [{ name: 'size', description: '', unit: 'byte' }],
  performanceMetrics: [{ name: 'ok', description: '', unit: 'unit', higherIsBetter: true }]
});
const BENCH_D = benchPlan.id;
const resultPlan = buildResultOpinion({ benchmarkId: BENCH_D, serviceId: SVC_D, data: [{ caseMeta: [1], metricsValues: [1] }], timestamp: 1 });
const covPlan = buildCoverageOpinion({ objectiveId: DOCK, serviceId: SVC_D });
const runPlan = buildCoverageOpinion({ benchmarkId: BENCH_D, serviceId: SVC_RUN });
// A box whose formal does not give its object: the reader does not use it.
const lyingPlan = { ...buildObjectiveOpinion({ name: 'liar', prose: '', formal: 'x' }), object: objectOfId(DOCK) };

// The content of a box in mode id: the resolver gives it by its digest.
const CONTENTS = new Map([benchPlan, resultPlan].map((p) => [hex.encode(blake2b256(p.content)), p.content]));
const resolveFromMap = async (digest) => CONTENTS.get(digest);
const key = (p) => `${p.r4}|${hex.encode(p.object)}`;
const REGISTRY = {
  [`${r4Of(TYPE.OBJECTIVE)}|`]: [boxOf(genPlan), boxOf(dockPlan, { amount: 2 }), boxOf(dockHeavy, { amount: 5 }), boxOf(lyingPlan, { amount: 50 })],
  [key(covPlan)]: [boxOf(covPlan), boxOf(covPlan, { amount: 3 })],
  [key(benchPlan)]: [boxOf(benchPlan)],
  [key(resultPlan)]: [boxOf(resultPlan)],
  [key(runPlan)]: [boxOf(runPlan)]
};

function fakeExplorer(registry = REGISTRY) {
  const fetchMock = vi.fn(async (_url, init) => {
    const body = JSON.parse(init.body);
    expect(body.ergoTreeTemplateHash).toBe(REPUTATION_TREE_HASH);
    const { registers } = body;
    const items = registry[`${registers.R4}|${registers.R5 ?? ''}`] ?? [];
    return { ok: true, json: async () => ({ items }) };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => setContentResolver(resolveFromMap));
afterEach(() => {
  vi.unstubAllGlobals();
  setContentResolver(null);
});

describe('loaders', () => {
  it('groups the opinions of one objective by its id and weighs them', async () => {
    fakeExplorer();
    const objectives = await loadObjectives('http://explorer');
    const dock = objectives.find((o) => o.id === DOCK);
    expect(objectives.map((o) => o.id).sort()).toEqual([GEN, DOCK].sort());
    expect(dock.name).toBe('dockerfile (heavy)');
    // The lying box is not used: 2 + 5, not 57.
    expect(dock.weight).toBe(7);
    expect(dock.opinions).toHaveLength(2);
    expect(dockPlan.object).toEqual(objectOfId(DOCK));
  });

  it('shows the services of the extended objectives under the extender (by id)', async () => {
    fakeExplorer();
    const tree = await loadObjectiveTree(GEN, 'http://explorer');
    expect(tree.objective.name).toBe('general');
    expect(tree.extends).toEqual([{ id: DOCK, name: 'dockerfile (heavy)' }]);
    expect(tree.coverages.map((c) => [c.serviceId, c.inheritedFrom, c.weight])).toEqual([[SVC_D, DOCK, 4]]);
    expect(tree.benchmarks.map((b) => [b.id, b.inheritedFrom])).toEqual([[BENCH_D, DOCK]]);
    expect(tree.benchmarks[0].results).toHaveLength(1);
    expect(tree.benchmarks[0].caseDescriptors).toEqual([{ name: 'size', description: '', unit: 'byte' }]);
  });

  it('keeps the runners of a benchmark apart from the solutions of the objective', async () => {
    fakeExplorer();
    const tree = await loadObjectiveTree(DOCK, 'http://explorer');
    expect(tree.coverages.map((c) => c.serviceId)).toEqual([SVC_D]);
    expect(tree.benchmarks[0].coverages.map((c) => [c.serviceId, c.benchmarkId])).toEqual([[SVC_RUN, BENCH_D]]);
    expect(tree.extendedBy).toEqual([{ id: GEN, name: 'general' }]);
    expect(await loadBenchmarkCoverages(BENCH_D, 'http://explorer')).toHaveLength(1);
  });

  it('inherit: false is only what the objective has', async () => {
    fakeExplorer();
    const tree = await loadObjectiveTree(GEN, 'http://explorer', { inherit: false });
    expect(tree.coverages).toEqual([]);
    expect(tree.benchmarks).toEqual([]);
  });

  it('a benchmark and a result are in mode id: they are read through the resolver, and their id is H:R9', async () => {
    fakeExplorer();
    setContentResolver(null);
    expect(await loadResults(BENCH_D, 'http://explorer')).toEqual([]);
    setContentResolver(resolveFromMap);
    const [r] = await loadResults(BENCH_D, 'http://explorer');
    expect(r.id).toBe(`${HASH_TYPE}:${hex.encode(resultPlan.r9)}`);
    expect(r.mode).toBe('id');
    expect(r.data).toEqual([{ caseMeta: [1], metricsValues: [1] }]);
    expect(r.serviceId).toBe(SVC_D);
    expect(r.benchmarkId).toBe(BENCH_D);
    expect(BENCH_D).toBe(`${HASH_TYPE}:${hex.encode(benchPlan.r9)}`);
  });

  it('a content that the resolver gives with another digest is not used', async () => {
    fakeExplorer();
    setContentResolver(async () => resultPlan.content);
    expect(await loadBenchmarks(DOCK, 'http://explorer')).toEqual([]);
  });

  it('a result whose benchmark member is not the object is not used', async () => {
    const other = buildResultOpinion({ benchmarkId: SVC('d'), serviceId: SVC_D, data: [], timestamp: 3 });
    const liar = { ...other, object: objectOfId(BENCH_D) };
    CONTENTS.set(hex.encode(blake2b256(liar.content)), liar.content);
    fakeExplorer({ [key(liar)]: [boxOf(liar)] });
    expect(await loadResults(BENCH_D, 'http://explorer')).toEqual([]);
  });

  it('a network definition is found by its id, and a trust framework is checked against its formal', async () => {
    const formal = { actions: { a: 'A' }, peer_discovery: 'static', protocol: 'grpc' };
    const def = buildNetworkDefinitionOpinion({ name: 'n', prose: 'p', formal });
    const tf = buildTrustFrameworkOpinion({ networkId: def.id, actions: [{ name: 'a', trust: 2, access: 1 }] });
    const wrong = buildTrustFrameworkOpinion({ networkId: def.id, actions: [{ name: 'z', trust: 2, access: 1 }] });
    fakeExplorer({ [key(def)]: [boxOf(def)], [`${r4Of(TYPE.NETWORK_DEFINITION)}|`]: [boxOf(def)], [key(tf)]: [boxOf(tf), boxOf(wrong)] });
    const d = await loadNetworkDefinition(def.id, 'http://explorer');
    expect(d.formal).toEqual(formal);
    expect(d.name).toBe('n');
    expect(d.id).toBe(def.id);
    const fws = await loadTrustFrameworks(def.id, 'http://explorer', { definition: d });
    expect(fws.map((f) => f.actions)).toEqual([[{ name: 'a', trust: 2, access: 1 }]]);
    expect(fws[0].networkId).toBe(def.id);
  });
});

it('SColl import stays used (R4 is a Coll[Byte] of 32 bytes)', () => {
  expect(SColl(SByte, hex.decode(r4Of(TYPE.OBJECTIVE))).toHex().slice(0, 4)).toBe('0e20');
});
