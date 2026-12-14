/**
 * Tests for the MCP publish surface (mcp/publish.mjs).
 *
 * Nothing here touches the network or a real wallet: `fetch` is mocked, the
 * seed is the public BIP-39 test mnemonic, and `publishOpinionWithSigner` (the
 * adapter of create_opinion in src/lib/registry/opinionTx.mjs) is mocked here. The real
 * builder is run in mcp/publish.unsigned.test.mjs, with only `fetch` mocked.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';

vi.mock('../src/lib/registry/opinionTx.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, publishOpinionWithSigner: vi.fn() };
});

import { publishOpinionWithSigner } from '../src/lib/registry/opinionTx.mjs';
import {
  makeSigner,
  signingMode,
  fetchMainBox,
  createObjective,
  createCoverage,
  createBenchmark,
  createResult,
  createNetworkDefinition,
  createTrustFramework,
  createOpinion,
  submitSignedTransaction
} from './publish.mjs';
import {
  OPINION_TYPES,
  REPUTATION_ERGO_TREE,
  HASH_TYPE,
  objectiveIdOf,
  objectOfId,
  idToBytes,
  idToHex,
  bytesToHex
} from '../src/lib/registry/core.mjs';

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const ADDRESS = '9hY16vzHmmfyVBwKeFGHvb2bMFsG94A1u7To1QGtuQ1xHHEwYS3';
const MAIN = 'a'.repeat(64);
const TOKEN = 'b'.repeat(64);
const SVC = `${HASH_TYPE}:${'1'.repeat(64)}`;
const OBJ = objectiveIdOf('f=1');
const BENCH = `${HASH_TYPE}:${'c'.repeat(64)}`;
const text = (b) => new TextDecoder().decode(b);

const reserveBox = (over = {}) => ({
  boxId: MAIN,
  value: 1000000,
  ergoTree: REPUTATION_ERGO_TREE,
  creationHeight: 800000,
  assets: [{ tokenId: TOKEN, amount: 1000 }],
  additionalRegisters: {
    R4: { serializedValue: '0e20' + 'd'.repeat(64) },
    R5: { serializedValue: '0e20' + TOKEN },
    R6: { serializedValue: '3d55000000' },
    R7: { serializedValue: '0e0100' },
    R8: { serializedValue: '0101' },
    R9: { serializedValue: '0e00' }
  },
  index: 0,
  transactionId: 'c'.repeat(64),
  ...over
});

const savedEnv = { ...process.env };
const originalFetch = globalThis.fetch;
beforeEach(() => {
  delete process.env.WALLET_SEED;
  delete process.env.WALLET_ADDRESS;
  publishOpinionWithSigner.mockReset();
});
afterEach(() => {
  process.env = { ...savedEnv };
  globalThis.fetch = originalFetch;
});

describe('signer selection', () => {
  it('internal mode when WALLET_SEED is set', () => {
    process.env.WALLET_SEED = SEED;
    expect(signingMode()).to.equal('internal');
    expect(makeSigner().constructor.name).to.equal('SeedSigner');
  });

  it('external mode with an address argument', () => {
    expect(signingMode()).to.equal('external');
    expect(makeSigner(ADDRESS).constructor.name).to.equal('UnsignedSigner');
  });

  it('external mode with WALLET_ADDRESS', () => {
    process.env.WALLET_ADDRESS = ADDRESS;
    expect(makeSigner().constructor.name).to.equal('UnsignedSigner');
  });

  it('external mode without any address fails with a clear message', () => {
    expect(() => makeSigner()).to.throw(/WALLET_ADDRESS/);
  });

  it('the internal signer derives the wallet address from the seed (no network)', async () => {
    process.env.WALLET_SEED = SEED;
    const addr = await makeSigner().getChangeAddress();
    expect(addr).to.match(/^9/);
  });
});

describe('fetchMainBox', () => {
  it('reads the reserve box of the new contract in EIP-12 shape', async () => {
    globalThis.fetch = vi.fn(async (url) => {
      expect(String(url)).to.contain(`/api/v1/boxes/${MAIN}`);
      return { ok: true, json: async () => reserveBox() };
    });
    const mb = await fetchMainBox(MAIN);
    expect(mb.token_id).to.equal(TOKEN);
    expect(mb.box.value).to.equal('1000000');
    expect(mb.box.assets[0].amount).to.equal('1000');
    expect(mb.box.additionalRegisters.R6).to.equal('3d55000000');
  });

  it('refuses a box of the old contract, a box with a Boolean R6, and a box that is not a reserve', async () => {
    const answer = (box) => {
      globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => box }));
    };
    answer(reserveBox({ ergoTree: '0008cd02abcd' }));
    await expect(fetchMainBox(MAIN)).rejects.toThrow(/reputation proof contract/);
    const boolR6 = reserveBox();
    boolR6.additionalRegisters.R6 = { serializedValue: '0100' };
    answer(boolR6);
    await expect(fetchMainBox(MAIN)).rejects.toThrow(/no R6/);
    const notReserve = reserveBox();
    notReserve.additionalRegisters.R5 = { serializedValue: '0e20' + 'f'.repeat(64) };
    answer(notReserve);
    await expect(fetchMainBox(MAIN)).rejects.toThrow(/not a reserve box/);
  });

  it('rejects a non-hex box id without hitting the network', async () => {
    globalThis.fetch = vi.fn();
    await expect(fetchMainBox('not-a-box')).rejects.toThrow(/64-char hex/);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('the uploads', () => {
  const mockExplorer = () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => reserveBox() }));
  };
  const lastCall = () => {
    const a = publishOpinionWithSigner.mock.calls.at(-1);
    return { signer: a[0], explorer: a[1], reserve: a[2], plan: a[3], amount: a[4] };
  };

  it('createObjective: external mode returns the unsigned tx and never signs/broadcasts', async () => {
    mockExplorer();
    publishOpinionWithSigner.mockResolvedValue({ kind: 'unsigned', transaction: { inputs: [], outputs: [] } });
    const out = await createObjective({ mainBoxId: MAIN, address: ADDRESS, name: 'N', prose: 'P', formal: 'f=1', tags: ['t'] });
    expect(out.submitted).to.equal(false);
    expect(out.mode).to.equal('external');
    expect(out.unsignedTransaction).to.deep.equal({ inputs: [], outputs: [] });
    expect(out.published.id).to.equal(OBJ);
    const c = lastCall();
    expect(c.signer.constructor.name).to.equal('UnsignedSigner');
    expect(c.plan.r4).to.equal(OPINION_TYPES.objective.r4Hex);
    expect(c.plan.object).to.deep.equal(objectOfId(OBJ));
    expect(c.explorer).to.be.a('string');
    expect(c.plan.locked).to.equal(true);
    expect(c.plan.positive).to.equal(true);
    expect(text(c.plan.content)).to.equal(
      '{"domain":"","extends":[],"formal":"f=1","name":"N","prose":"P","source":null,"tags":["t"]}'
    );
  });

  it('createObjective: internal mode uses the seed signer and reports the txId', async () => {
    process.env.WALLET_SEED = SEED;
    mockExplorer();
    publishOpinionWithSigner.mockResolvedValue({ kind: 'submitted', txId: 'f'.repeat(64) });
    const out = await createObjective({ mainBoxId: MAIN, name: 'N', prose: 'P', formal: 'f=1' });
    expect(out.submitted).to.equal(true);
    expect(out.txId).to.equal('f'.repeat(64));
    expect(lastCall().signer.constructor.name).to.equal('SeedSigner');
  });

  it('createObjective refuses an empty formal (its id is the id of the formal)', async () => {
    mockExplorer();
    await expect(createObjective({ mainBoxId: MAIN, address: ADDRESS, name: 'N', prose: 'P', formal: '' })).rejects.toThrow(/formal/);
    expect(publishOpinionWithSigner).not.toHaveBeenCalled();
  });

  it('createCoverage: objective-coverage, or benchmark-runner with a benchmark id', async () => {
    mockExplorer();
    publishOpinionWithSigner.mockResolvedValue({ kind: 'unsigned', transaction: {} });
    await createCoverage({ mainBoxId: MAIN, address: ADDRESS, objectiveId: OBJ, serviceId: SVC });
    let c = lastCall();
    expect(c.plan.r4).to.equal(OPINION_TYPES['objective-coverage'].r4Hex);
    expect(c.plan.object).to.deep.equal(objectOfId(OBJ));
    expect(c.plan.content).to.deep.equal(idToBytes(SVC));
    await createCoverage({ mainBoxId: MAIN, address: ADDRESS, benchmarkId: BENCH, serviceId: SVC });
    c = lastCall();
    expect(c.plan.r4).to.equal(OPINION_TYPES['benchmark-runner'].r4Hex);
    expect(c.plan.object).to.deep.equal(objectOfId(BENCH));
  });

  it('createBenchmark writes the canonical content and its id', async () => {
    mockExplorer();
    publishOpinionWithSigner.mockResolvedValue({ kind: 'unsigned', transaction: {} });
    const out = await createBenchmark({
      mainBoxId: MAIN,
      address: ADDRESS,
      objectiveId: OBJ,
      name: 'B',
      caseDescriptors: [{ name: 'c', description: 'd', unit: 'byte' }],
      performanceMetrics: [{ name: 'm', description: 'd', unit: 'microsecond', higherIsBetter: false }]
    });
    const c = lastCall();
    expect(c.plan.r4).to.equal(OPINION_TYPES['objective-benchmark'].r4Hex);
    expect(c.plan.object).to.deep.equal(objectOfId(OBJ));
    expect(c.plan.mode).to.equal('id');
    const content = JSON.parse(text(c.plan.content));
    expect(content.objective).to.equal(bytesToHex(objectOfId(OBJ)));
    expect(content.performance_metrics).to.deep.equal([
      { description: 'd', higher_is_better: false, name: 'm', unit: 'microsecond' }
    ]);
    expect(out.published.id).to.match(new RegExp(`^${HASH_TYPE}:`));
    expect(out.published.contentHex).to.be.a('string');
  });

  it('createResult maps the tensor and points at the benchmark id', async () => {
    mockExplorer();
    publishOpinionWithSigner.mockResolvedValue({ kind: 'unsigned', transaction: {} });
    await createResult({
      mainBoxId: MAIN,
      address: ADDRESS,
      benchmarkId: BENCH,
      serviceId: SVC,
      data: [{ caseMeta: [1], metricsValues: [2, 3] }],
      timestamp: 42,
      tokenAmount: 5
    });
    const c = lastCall();
    expect(c.plan.r4).to.equal(OPINION_TYPES['benchmark-result'].r4Hex);
    expect(c.plan.object).to.deep.equal(objectOfId(BENCH));
    expect(c.amount).to.equal(5);
    expect(JSON.parse(text(c.plan.content))).to.deep.equal({
      benchmark: 'c'.repeat(64),
      data: [{ case_meta: [1], metrics_values: [2, 3] }],
      notes: '',
      service: idToHex(SVC),
      source: null,
      timestamp: 42
    });
  });

  it('createNetworkDefinition and createTrustFramework', async () => {
    mockExplorer();
    publishOpinionWithSigner.mockResolvedValue({ kind: 'unsigned', transaction: {} });
    const formal = { actions: { a: 'A' }, peer_discovery: 'static', protocol: 'grpc' };
    const out = await createNetworkDefinition({ mainBoxId: MAIN, address: ADDRESS, name: 'n', prose: 'p', formal });
    expect(out.published.id).to.equal(objectiveIdOf('{"actions":{"a":"A"},"peer_discovery":"static","protocol":"grpc"}'));
    expect(lastCall().plan.r4).to.equal(OPINION_TYPES['network-definition'].r4Hex);
    await createTrustFramework({
      mainBoxId: MAIN,
      address: ADDRESS,
      networkId: out.published.id,
      networkFormal: formal,
      actions: [{ name: 'a', trust: 1, access: 1 }]
    });
    expect(lastCall().plan.r4).to.equal(OPINION_TYPES['dependency-trust-framework'].r4Hex);
  });

  it('createOpinion is a dispute by default (positive false)', async () => {
    mockExplorer();
    publishOpinionWithSigner.mockResolvedValue({ kind: 'unsigned', transaction: {} });
    await createOpinion({
      mainBoxId: MAIN,
      address: ADDRESS,
      type: 'objective-coverage',
      hex: true,
      object: bytesToHex(objectOfId(OBJ)),
      content: idToHex(SVC)
    });
    const c = lastCall();
    expect(c.plan.positive).to.equal(false);
    expect(c.plan.object).to.deep.equal(objectOfId(OBJ));
    expect(c.plan.content).to.deep.equal(idToBytes(SVC));
  });
});

describe('submitSignedTransaction', () => {
  const signed = { id: 'x', inputs: [{ boxId: 'i', spendingProof: { proofBytes: 'aa', extension: {} } }], outputs: [{}] };

  it('posts the signed tx to the node and returns the tx id', async () => {
    process.env.CELAUT_NODE_URI = 'http://node.test:9053';
    globalThis.fetch = vi.fn(async (url, init) => {
      expect(String(url)).to.equal('http://node.test:9053/transactions');
      expect(JSON.parse(init.body)).to.deep.equal(signed);
      return { ok: true, json: async () => 'f'.repeat(64) };
    });
    expect(await submitSignedTransaction({ signedTransaction: JSON.stringify(signed) })).to.deep.equal({
      submitted: true,
      txId: 'f'.repeat(64)
    });
  });

  it('rejects an unsigned transaction without calling the node', async () => {
    globalThis.fetch = vi.fn();
    await expect(
      submitSignedTransaction({ signedTransaction: { inputs: [{ boxId: 'i' }], outputs: [{}] } })
    ).rejects.toThrow(/not signed/);
    await expect(submitSignedTransaction({ signedTransaction: 'nope' })).rejects.toThrow(/JSON/);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('surfaces a node rejection', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 400, text: async () => 'bad' }));
    await expect(submitSignedTransaction({ signedTransaction: signed })).rejects.toThrow(/HTTP 400 bad/);
  });
});
