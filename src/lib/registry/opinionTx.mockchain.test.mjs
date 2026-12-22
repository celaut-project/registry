/**
 * The transactions of src/lib/registry/opinionTx.mjs (create_opinion of sigma-reputation-system) pass
 * the script of the reputation proof contract (the ErgoTree of the library), on a @fleet-sdk/mock-chain. Nothing goes to a network.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { MockChain } from '@fleet-sdk/mock-chain';
import { SAFE_MIN_BOX_VALUE } from '@fleet-sdk/core';
import { SColl, SByte, SPair, SBool } from '@fleet-sdk/serializer';
import { hex } from '@fleet-sdk/crypto';
import { ergo_tree, PROOF_DESCRIPTION_TYPE_ID } from 'sigma-reputation-system/node';
import {
  REPUTATION_ERGO_TREE,
  HASH_TYPE,
  objectiveIdOf,
  bytesToHex,
  blake2bHex,
  parseOpinionBox,
  buildObjectiveOpinion,
  buildBenchmarkOpinion,
  buildCoverageOpinion,
  buildResultOpinion,
  buildServiceDataOpinion,
  buildNetworkDefinitionOpinion,
  buildSynonymOpinion,
  buildSubsetOpinion,
  parseClaimObject
} from './core.mjs';
import { publishOpinionWithSigner, parseReserveBox } from './opinionTx.mjs';

const SVC = `${HASH_TYPE}:${'1'.repeat(64)}`;

// The library writes its parameters to the console for each opinion.
beforeAll(() => void vi.spyOn(console, 'log').mockImplementation(() => {}));
afterAll(() => vi.restoreAllMocks());

function setup() {
  const chain = new MockChain({ height: 800_000 });
  const owner = chain.newParty('Owner');
  owner.addBalance({ nanoergs: 100_000_000n });
  const proof = chain.addParty(REPUTATION_ERGO_TREE, 'Proof');
  const tokenId = 'ab'.repeat(32);
  proof.addUTxOs({
    creationHeight: chain.height,
    ergoTree: REPUTATION_ERGO_TREE,
    value: SAFE_MIN_BOX_VALUE,
    assets: [{ tokenId, amount: 1000n }],
    additionalRegisters: {
      R4: SColl(SByte, hex.decode(PROOF_DESCRIPTION_TYPE_ID)).toHex(),
      R5: SColl(SByte, hex.decode(tokenId)).toHex(),
      R6: SPair(SBool(false), SPair(SBool(false), SBool(false))).toHex(),
      R7: SColl(SByte, hex.decode(owner.address.ergoTree)).toHex(),
      R8: SBool(true).toHex(),
      R9: SColl(SByte, new Uint8Array()).toHex()
    }
  });
  const box = proof.utxos.toArray()[0];
  const reserve = parseReserveBox({ ...box, value: String(box.value), assets: box.assets.map((a) => ({ ...a, amount: String(a.amount) })) });
  const signerOf = (party) => ({
    getChangeAddress: async () => party.address.encode(),
    getUtxos: async () => party.utxos.toArray(),
    getCurrentHeight: async () => chain.height,
    finalize: async (tx) => ({ kind: 'unsigned', transaction: tx })
  });
  return { chain, owner, reserve, signer: signerOf(owner), signerOf };
}

/** Publish a plan through the module, and run the transaction on the chain. */
async function run({ chain, owner, reserve, signer }, plan, amount = 1, options) {
  const result = await publishOpinionWithSigner(signer, 'http://explorer', reserve, plan, amount, options);
  expect(result.kind).toBe('unsigned');
  const ok = chain.execute(result.transaction, { signers: [owner], throw: false });
  return { ok, tx: result.transaction };
}

/** The opinion box of a transaction (the output with R4 of the type). */
const opinionOf = (tx, plan) => {
  const out = tx.outputs.find((o) => o.additionalRegisters.R4 === SColl(SByte, hex.decode(plan.r4)).toHex());
  return parseOpinionBox({
    boxId: 'f'.repeat(64),
    ergoTree: out.ergoTree,
    assets: out.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
    additionalRegisters: Object.fromEntries(Object.entries(out.additionalRegisters).map(([k, v]) => [k, { serializedValue: v }]))
  });
};

describe('the library and the registry agree on the contract', () => {
  it('the ErgoTree of sigma-reputation-system is the one of the protocol file', () => {
    expect(ergo_tree).toBe(REPUTATION_ERGO_TREE);
  });
});

describe('the contract accepts the registry transactions (mock chain)', () => {
  const [A, B] = ['a', 'b'].map((c) => `${HASH_TYPE}:${c.repeat(64)}`);
  it.each([
    ['a synonym with no content', buildSynonymOpinion({ ids: [A, B] }, { positive: false })],
    ['a synonym with a derivation', buildSynonymOpinion({ ids: [A, B], derivation: { from: A, pairs: [] } })],
    ['a subset', buildSubsetOpinion({ subsetId: B, wholeId: A })]
  ])('%s: the object stays in R5 (not its digest)', async (_, plan) => {
    const env = setup();
    const { ok, tx } = await run(env, plan);
    expect(ok).toBe(true);
    const op = opinionOf(tx, plan);
    expect(op.object).toEqual(plan.object);
    expect(op.content).toEqual(plan.content);
    expect(op.positive).toBe(plan.positive);
    expect(parseClaimObject(op.object, plan.type)).toBeDefined();
  });

  it('an inline objective (content is text, written by the library)', async () => {
    const s = setup();
    const plan = buildObjectiveOpinion({ name: 'n', prose: 'p', formal: 'f=1' });
    const { ok, tx } = await run(s, plan, 3);
    expect(ok).toBe(true);
    const op = opinionOf(tx, plan);
    expect(op.mode).toBe('inline');
    expect(op.object).toEqual(plan.object);
    expect(op.content).toEqual(plan.content);
    expect(op.amount).toBe(3);
    expect(op.positive).toBe(true);
  });

  it('an inline objective-coverage opinion (the content is bytes)', async () => {
    const s = setup();
    const plan = buildCoverageOpinion({ objectiveId: objectiveIdOf('f'), serviceId: SVC });
    const { ok, tx } = await run(s, plan, 10);
    expect(ok).toBe(true);
    const op = opinionOf(tx, plan);
    expect(op.object).toEqual(plan.object);
    expect(op.content).toEqual(plan.content);
    expect(op.content).toHaveLength(64);
  });

  it('service-data (the content is bytes that are not UTF-8)', async () => {
    const s = setup();
    const plan = buildServiceDataOpinion({ serviceId: SVC, contentHex: 'ff00c080' });
    const { ok, tx } = await run(s, plan);
    expect(ok).toBe(true);
    expect(opinionOf(tx, plan).content).toEqual(new Uint8Array([0xff, 0x00, 0xc0, 0x80]));
  });

  it('a result in mode id: R9 is the digest, and the store gets the content before the box', async () => {
    const s = setup();
    const plan = buildResultOpinion({ benchmarkId: `${HASH_TYPE}:${'c'.repeat(64)}`, serviceId: SVC, data: [], timestamp: 1 });
    const published = [];
    const contentStore = { publish: async (bytes, digest) => void published.push([bytes, digest]), resolve: async () => null };
    const { ok, tx } = await run(s, plan, 1, { contentStore });
    expect(ok).toBe(true);
    expect(published).toEqual([[plan.content, blake2bHex(plan.content)]]);
    const op = opinionOf(tx, plan);
    expect(op.mode).toBe('id');
    expect(bytesToHex(op.r9)).toBe(blake2bHex(plan.content));
    expect(`${HASH_TYPE}:${op.contentDigest}`).toBe(plan.id);
  });

  it('a benchmark in mode id with no store still builds: the publisher makes the content available', async () => {
    const s = setup();
    const plan = buildBenchmarkOpinion({
      objectiveId: objectiveIdOf('f'),
      name: 'b',
      caseDescriptors: [{ name: 'size', description: '', unit: 'byte' }],
      performanceMetrics: [{ name: 'time', description: '', unit: 'microsecond', higherIsBetter: false }]
    });
    expect((await run(s, plan)).ok).toBe(true);
  });

  it('a large objective goes in mode auto: id, with the store', async () => {
    const s = setup();
    const plan = buildObjectiveOpinion({ name: 'n', prose: 'x'.repeat(3000), formal: 'f=1' });
    expect(plan.mode).toBe('id');
    const published = [];
    const { ok, tx } = await run(s, plan, 1, { contentStore: { publish: async (b, d) => void published.push(d), resolve: async () => null } });
    expect(ok).toBe(true);
    expect(published).toEqual([blake2bHex(plan.content)]);
    expect(opinionOf(tx, plan).mode).toBe('id');
  });

  it('a network definition and a locked opinion', async () => {
    const s = setup();
    const plan = buildNetworkDefinitionOpinion(
      { name: 'n', prose: '', formal: { actions: { a: 'A' }, peer_discovery: 'x', protocol: 'y' } },
      { locked: true, positive: false }
    );
    const { ok, tx } = await run(s, plan);
    expect(ok).toBe(true);
    const op = opinionOf(tx, plan);
    expect(op.locked).toBe(true);
    expect(op.positive).toBe(false);
  });

  it('another party cannot spend the reserve box', async () => {
    const s = setup();
    const other = s.chain.newParty('Other');
    other.addBalance({ nanoergs: 100_000_000n });
    const plan = buildCoverageOpinion({ objectiveId: objectiveIdOf('f'), serviceId: SVC });
    const result = await publishOpinionWithSigner(s.signerOf(other), 'http://explorer', s.reserve, plan, 1);
    expect(s.chain.execute(result.transaction, { signers: [other], throw: false })).toBe(false);
  });

  it('the reserve box keeps at least one proof token', async () => {
    const s = setup();
    const plan = buildCoverageOpinion({ objectiveId: objectiveIdOf('f'), serviceId: SVC });
    await expect(publishOpinionWithSigner(s.signer, 'http://explorer', s.reserve, plan, 1000)).rejects.toThrow(/keep at least one/);
    await expect(publishOpinionWithSigner(s.signer, 'http://explorer', s.reserve, plan, 0)).rejects.toThrow(/more than 0/);
  });
});

describe('parseReserveBox', () => {
  it('refuses a box that is not a reserve box of the contract', () => {
    const { reserve } = setup();
    const raw = { ...reserve.box, ergoTree: '0008cd' };
    expect(() => parseReserveBox(raw)).toThrow(/not a box of the reputation proof contract/);
    const notReserve = { ...reserve.box, additionalRegisters: { ...reserve.box.additionalRegisters, R5: SColl(SByte, new Uint8Array(32)).toHex() } };
    expect(() => parseReserveBox(notReserve)).toThrow(/not a reserve box/);
    expect(() => parseReserveBox(null)).toThrow(/No reserve box/);
  });
});
