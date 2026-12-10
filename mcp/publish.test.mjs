/**
 * Tests for the MCP publish surface (mcp/publish.mjs).
 *
 * Nothing here touches the network or a real wallet: `fetch` is mocked, the
 * seed is the public BIP-39 test mnemonic, and `create_opinion_with_signer` is
 * mocked here. The real builder (create_opinion_with_signer + UnsignedSigner +
 * Fleet SDK) is exercised in mcp/publish.unsigned.test.mjs, with only `fetch`
 * mocked. No test uses mock-chain, and the real SeedSigner signing path is not
 * run end to end.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';

vi.mock('reputation-system/node', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, create_opinion_with_signer: vi.fn() };
});

import { create_opinion_with_signer } from 'reputation-system/node';
import {
  makeSigner,
  signingMode,
  fetchMainBox,
  createObjective,
  createCoverage,
  createBenchmark,
  createResult,
  submitSignedTransaction
} from './publish.mjs';
import {
  __setObjectiveTypeIdForTests,
  COVERAGE_TYPE_ID,
  BENCHMARK_TYPE_ID,
  RESULT_TYPE_ID
} from '../src/lib/registry/core.mjs';

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const ADDRESS = '9hY16vzHmmfyVBwKeFGHvb2bMFsG94A1u7To1QGtuQ1xHHEwYS3';
const MAIN = 'a'.repeat(64);
const OBJ_TYPE = 'e'.repeat(64);

const explorerBox = () => {
  const typeNftId = 'd'.repeat(64);
  const token = 'b'.repeat(64);
  return {
    boxId: MAIN,
    value: 1000000,
    ergoTree: '0008cd02abcd',
    creationHeight: 800000,
    assets: [{ tokenId: token, amount: 1000 }],
    additionalRegisters: {
      R4: { serializedValue: '0e20' + typeNftId, renderedValue: typeNftId },
      R5: { serializedValue: '0e20' + token, renderedValue: token },
      R6: { serializedValue: '0400', renderedValue: 'false' },
      R8: { serializedValue: '0401', renderedValue: 'true' }
    },
    index: 0,
    transactionId: 'c'.repeat(64)
  };
};

const savedEnv = { ...process.env };
const originalFetch = globalThis.fetch;
beforeEach(() => {
  delete process.env.WALLET_SEED;
  delete process.env.WALLET_ADDRESS;
  create_opinion_with_signer.mockReset();
});
afterEach(() => {
  process.env = { ...savedEnv };
  globalThis.fetch = originalFetch;
  __setObjectiveTypeIdForTests();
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
  it('shapes an explorer box into the RPBox create_opinion expects', async () => {
    globalThis.fetch = vi.fn(async (url) => {
      expect(String(url)).to.contain(`/api/v1/boxes/${MAIN}`);
      return { ok: true, json: async () => explorerBox() };
    });
    const mb = await fetchMainBox(MAIN);
    expect(mb.type.tokenId).to.equal('d'.repeat(64));
    expect(mb.token_id).to.equal('b'.repeat(64));
    expect(mb.token_amount).to.equal(1000);
    expect(mb.box.value).to.equal('1000000');
    expect(mb.box.assets[0].amount).to.equal('1000');
    expect(mb.box.additionalRegisters.R4).to.equal('0e20' + 'd'.repeat(64));
    expect(mb.is_locked).to.equal(false);
    expect(mb.polarization).to.equal(true);
  });

  it('rejects a non-hex box id without hitting the network', async () => {
    globalThis.fetch = vi.fn();
    await expect(fetchMainBox('not-a-box')).rejects.toThrow(/64-char hex/);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('the four uploads', () => {
  const mockExplorer = () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => explorerBox() }));
  };
  const lastCall = () => {
    const a = create_opinion_with_signer.mock.calls.at(-1);
    return {
      signer: a[0],
      amount: a[2],
      type: a[3],
      pointer: a[4],
      polarization: a[5],
      content: a[6],
      locked: a[7]
    };
  };

  it('createObjective: external mode returns the unsigned tx and never signs/broadcasts', async () => {
    __setObjectiveTypeIdForTests(OBJ_TYPE);
    mockExplorer();
    create_opinion_with_signer.mockResolvedValue({ kind: 'unsigned', transaction: { inputs: [], outputs: [] } });
    const out = await createObjective({ mainBoxId: MAIN, address: ADDRESS, name: 'N', prose: 'P', tags: ['t'] });
    expect(out.submitted).to.equal(false);
    expect(out.mode).to.equal('external');
    expect(out.unsignedTransaction).to.deep.equal({ inputs: [], outputs: [] });
    const c = lastCall();
    expect(c.signer.constructor.name).to.equal('UnsignedSigner');
    expect(c.type).to.equal(OBJ_TYPE);
    expect(c.pointer).to.equal('');
    expect(c.locked).to.equal(true);
    expect(c.content).to.include({ name: 'N', prose: 'P', formal: '', domain: '' });
    expect(c.content.tags).to.deep.equal(['t']);
    expect(c.content.extended_objective_boxes).to.deep.equal([]);
  });

  it('createObjective: internal mode uses the seed signer and reports the txId', async () => {
    process.env.WALLET_SEED = SEED;
    __setObjectiveTypeIdForTests(OBJ_TYPE);
    mockExplorer();
    create_opinion_with_signer.mockResolvedValue({ kind: 'submitted', txId: 'f'.repeat(64) });
    const out = await createObjective({ mainBoxId: MAIN, name: 'N', prose: 'P' });
    expect(out).to.deep.equal({ mode: 'internal', submitted: true, txId: 'f'.repeat(64) });
    expect(lastCall().signer.constructor.name).to.equal('SeedSigner');
  });

  it('createObjective refuses while the Objective Type NFT is a placeholder', async () => {
    mockExplorer();
    await expect(createObjective({ mainBoxId: MAIN, address: ADDRESS, name: 'N', prose: 'P' })).rejects.toThrow(
      /placeholder/
    );
    expect(create_opinion_with_signer).not.toHaveBeenCalled();
  });

  it('createCoverage points at the objective, or at the benchmark when given', async () => {
    mockExplorer();
    create_opinion_with_signer.mockResolvedValue({ kind: 'unsigned', transaction: {} });
    await createCoverage({ mainBoxId: MAIN, address: ADDRESS, objectiveBoxId: 'o1', serviceId: 's1' });
    let c = lastCall();
    expect(c.type).to.equal(COVERAGE_TYPE_ID);
    expect(c.pointer).to.equal('o1');
    expect(c.content).to.deep.equal({ objective_box_id: 'o1', benchmark_id: null, service_id: 's1' });
    await createCoverage({ mainBoxId: MAIN, address: ADDRESS, objectiveBoxId: 'o1', benchmarkId: 'b1' });
    c = lastCall();
    expect(c.pointer).to.equal('b1');
    expect(c.content.benchmark_id).to.equal('b1');
  });

  it('createBenchmark writes snake_case higher_is_better', async () => {
    mockExplorer();
    create_opinion_with_signer.mockResolvedValue({ kind: 'unsigned', transaction: {} });
    await createBenchmark({
      mainBoxId: MAIN,
      address: ADDRESS,
      objectiveBoxId: 'o1',
      name: 'B',
      caseDescriptors: [{ name: 'c', description: 'd' }],
      performanceMetrics: [{ name: 'm', description: 'd', higherIsBetter: true }]
    });
    const c = lastCall();
    expect(c.type).to.equal(BENCHMARK_TYPE_ID);
    expect(c.pointer).to.equal('o1');
    expect(c.content.performance_metrics).to.deep.equal([{ name: 'm', description: 'd', higher_is_better: true }]);
    expect(c.content.case_descriptors).to.deep.equal([{ name: 'c', description: 'd' }]);
  });

  it('createResult maps the tensor and points at the benchmark', async () => {
    mockExplorer();
    create_opinion_with_signer.mockResolvedValue({ kind: 'unsigned', transaction: {} });
    await createResult({
      mainBoxId: MAIN,
      address: ADDRESS,
      benchmarkId: 'b1',
      serviceId: 's1',
      data: [{ caseMeta: [1], metricsValues: [2, 3] }],
      timestamp: 42,
      tokenAmount: 5
    });
    const c = lastCall();
    expect(c.type).to.equal(RESULT_TYPE_ID);
    expect(c.pointer).to.equal('b1');
    expect(c.amount).to.equal(5);
    expect(c.content.data).to.deep.equal([{ case_meta: [1], metrics_values: [2, 3] }]);
    expect(c.content).to.include({ benchmark_id: 'b1', service_id: 's1', timestamp: 42 });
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
