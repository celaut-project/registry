import { describe, it, expect, vi, afterEach } from 'vitest';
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
  canonicalJson,
  parseStrictJson,
  objectiveIdOf,
  idOfBytes,
  utf8Bytes,
  applyObjectiveInheritance,
  collectExtended,
  collectExtenders,
  loadObjectives,
  loadObjectiveTree,
  loadBenchmarkCoverages,
  loadResults,
  loadStrictDefinition,
  loadTrustFrameworks,
  buildObjectiveOpinion,
  buildBenchmarkOpinion,
  buildResultOpinion,
  buildCoverageOpinion,
  buildStrictDefinitionOpinion,
  buildTrustFrameworkOpinion,
  buildServiceMetadataOpinion,
  parseObjectiveContent,
  parseResultContent,
  selectMode
} from './core.mjs';

const TOKEN = 'e'.repeat(64);
const OWNER = new Uint8Array([0x00, 0x08, 0xcd]);
const SVC = (c) => `${HASH_TYPE}:${c.repeat(64)}`;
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

describe('strict JSON and canonical form', () => {
  it('sorts members and has no white space', () => {
    expect(new TextDecoder().decode(canonicalJson({ b: 1, a: [true, null, 'x'] }))).toBe('{"a":[true,null,"x"],"b":1}');
  });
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

describe('parseOpinionBox', () => {
  const plan = buildServiceMetadataOpinion({ serviceId: SVC('1'), content: { name: 'n', description: 'd', tags: [] } });

  it('reads the new layout: R4 digest, exact R5, R6 pair', () => {
    const op = parseOpinionBox(boxOf(plan, { amount: 7 }));
    expect(op.type).toBe(TYPE.SERVICE_METADATA);
    expect(op.objectText).toBe(SVC('1'));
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
});

describe('builders', () => {
  it('objective: R5 = the id of the formal, R4 = the digest of the objective formal', () => {
    const p = buildObjectiveOpinion({ name: 'N', prose: 'P', formal: 'f=1', extends: [SVC('b'), SVC('a')] });
    expect(p.r4).toBe(OPINION_TYPES.objective.r4Hex);
    expect(new TextDecoder().decode(p.object)).toBe(objectiveIdOf('f=1'));
    const c = JSON.parse(new TextDecoder().decode(p.content));
    expect(Object.keys(c)).toEqual(['domain', 'extends', 'formal', 'name', 'prose', 'source', 'tags']);
    expect(c.extends).toEqual([SVC('a'), SVC('b')]);
    expect(p.mode).toBe('inline');
    expect(parseObjectiveContent(p.content, objectiveIdOf('f=1'))).toBeTruthy();
    expect(() => buildObjectiveOpinion({ name: 'N', prose: 'P', formal: '' })).toThrow(/formal/);
  });
  it('the formal must give the object', () => {
    const p = buildObjectiveOpinion({ name: 'N', prose: 'P', formal: 'f=1' });
    expect(parseObjectiveContent(p.content, objectiveIdOf('f=2'))).toBeUndefined();
  });
  it('coverage and runner are two types; the content is the service id', () => {
    const obj = objectiveIdOf('f');
    const cov = buildCoverageOpinion({ objectiveId: obj, serviceId: SVC('1') });
    expect(cov.type).toBe(TYPE.COVERAGE);
    expect(new TextDecoder().decode(cov.content)).toBe(SVC('1'));
    const run = buildCoverageOpinion({ benchmarkId: SVC('c'), serviceId: SVC('1') });
    expect(run.type).toBe(TYPE.RUNNER);
    expect(() => buildCoverageOpinion({ objectiveId: obj, serviceId: 'abc' })).toThrow(/service id/);
  });
  it('a large result goes in mode id, R9 = the digest', () => {
    const p = buildResultOpinion({
      benchmarkId: SVC('c'),
      serviceId: SVC('1'),
      data: Array.from({ length: 400 }, () => ({ caseMeta: [1, 2], metricsValues: [3.5] })),
      notes: '',
      timestamp: 1
    });
    expect(p.mode).toBe('id');
    expect(hex.encode(p.r9)).toBe(hex.encode(blake2b256(p.content)));
    expect(p.id).toBe(idOfBytes(p.content));
    expect(selectMode(new Uint8Array(10), new Uint8Array(10))).toBe('inline');
  });
  it('strict definition: formal is a string, R5 is its id; network form is checked', () => {
    const formal = '{"actions":{"a":"A"},"peer_discovery":"static","protocol":"grpc"}';
    const p = buildStrictDefinitionOpinion({ kind: 'network', tag: 'network:x', prose: 'p', formal });
    expect(p.id).toBe(objectiveIdOf(formal));
    expect(() => buildStrictDefinitionOpinion({ kind: 'network', tag: 'network:x', prose: 'p', formal: '{}' })).toThrow();
    expect(() => buildStrictDefinitionOpinion({ kind: 'network', tag: 'objective:x', prose: 'p', formal })).toThrow();
    const tf = buildTrustFrameworkOpinion({ definitionId: p.id, networkFormal: formal, actions: [{ name: 'a', trust: 1, access: 2 }] });
    expect(new TextDecoder().decode(tf.content)).toBe('{"actions":[{"access":2,"name":"a","trust":1}]}');
    expect(() => buildTrustFrameworkOpinion({ definitionId: p.id, networkFormal: formal, actions: [{ name: 'b', trust: 1, access: 2 }] })).toThrow();
  });
  it('result: a case whose lengths do not match the benchmark is dropped', () => {
    const p = buildResultOpinion({
      benchmarkId: SVC('c'),
      serviceId: SVC('1'),
      data: [{ caseMeta: [1], metricsValues: [2] }, { caseMeta: [1, 2], metricsValues: [2] }],
      timestamp: 5
    });
    const c = parseResultContent(p.content, { caseDescriptors: [{}], performanceMetrics: [{}] });
    expect(c.data).toHaveLength(1);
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
  caseDescriptors: [{ name: 'size', description: '' }],
  performanceMetrics: [{ name: 'ok', description: '', higherIsBetter: true }]
});
const BENCH_D = benchPlan.id;
const resultPlan = buildResultOpinion({ benchmarkId: BENCH_D, serviceId: SVC_D, data: [{ caseMeta: [1], metricsValues: [1] }], timestamp: 1 });
const covPlan = buildCoverageOpinion({ objectiveId: DOCK, serviceId: SVC_D });
const runPlan = buildCoverageOpinion({ benchmarkId: BENCH_D, serviceId: SVC_RUN });
// A box whose formal does not give its object: the reader does not use it.
const lyingPlan = { ...buildObjectiveOpinion({ name: 'liar', prose: '', formal: 'x' }), object: utf8Bytes(DOCK) };

const objText = (p) => new TextDecoder().decode(p.object);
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
    expect(objText(dockPlan)).toBe(DOCK);
  });

  it('shows the services of the extended objectives under the extender (by id)', async () => {
    fakeExplorer();
    const tree = await loadObjectiveTree(GEN, 'http://explorer');
    expect(tree.objective.name).toBe('general');
    expect(tree.extends).toEqual([{ id: DOCK, name: 'dockerfile (heavy)' }]);
    expect(tree.coverages.map((c) => [c.serviceId, c.inheritedFrom, c.weight])).toEqual([[SVC_D, DOCK, 4]]);
    expect(tree.benchmarks.map((b) => [b.id, b.inheritedFrom])).toEqual([[BENCH_D, DOCK]]);
    expect(tree.benchmarks[0].results).toHaveLength(1);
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

  it('a result in mode id is read through the resolver, and its id is H:R9', async () => {
    const idPlan = buildResultOpinion({ benchmarkId: BENCH_D, serviceId: SVC_D, data: [], timestamp: 2 }, { mode: 'id' });
    fakeExplorer({ [key(idPlan)]: [boxOf(idPlan)] });
    expect(await loadResults(BENCH_D, 'http://explorer')).toEqual([]);
    setContentResolver(async () => idPlan.content);
    const [r] = await loadResults(BENCH_D, 'http://explorer');
    expect(r.id).toBe(`${HASH_TYPE}:${hex.encode(idPlan.r9)}`);
    expect(r.mode).toBe('id');
  });

  it('a trust framework is found by the definition id and checked against its formal', async () => {
    const formal = '{"actions":{"a":"A"},"peer_discovery":"static","protocol":"grpc"}';
    const def = buildStrictDefinitionOpinion({ kind: 'network', tag: 'network:x', prose: 'p', formal });
    const tf = buildTrustFrameworkOpinion({ definitionId: def.id, actions: [{ name: 'a', trust: 2, access: 1 }] });
    const wrong = buildTrustFrameworkOpinion({ definitionId: def.id, actions: [{ name: 'z', trust: 2, access: 1 }] });
    fakeExplorer({ [key(def)]: [boxOf(def)], [key(tf)]: [boxOf(tf), boxOf(wrong)] });
    const d = await loadStrictDefinition(def.id, 'http://explorer');
    expect(d.content.formal).toBe(formal);
    const fws = await loadTrustFrameworks(def.id, 'http://explorer', { definition: d });
    expect(fws.map((f) => f.actions)).toEqual([[{ name: 'a', trust: 2, access: 1 }]]);
  });
});

it('SColl import stays used (R4 is a Coll[Byte] of 32 bytes)', () => {
  expect(SColl(SByte, hex.decode(r4Of(TYPE.OBJECTIVE))).toHex().slice(0, 4)).toBe('0e20');
});
