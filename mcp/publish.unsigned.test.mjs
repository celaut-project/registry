/**
 * End-to-end test of the EXTERNAL signing path with the REAL Fleet adapter
 * (src/lib/registry/proofTx.mjs) and the REAL `UnsignedSigner` of reputation-system.
 * Only the network is mocked: `fetch` answers the explorer calls from in-memory
 * data. Nothing is signed or broadcast.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { ErgoAddress } from '@fleet-sdk/core';
import { serializeBox, SPair, SBool, SColl, SByte } from '@fleet-sdk/serializer';
import { blake2b256, hex } from '@fleet-sdk/crypto';
import { createCoverage, createResult } from './publish.mjs';
import { OPINION_TYPES, REPUTATION_ERGO_TREE, HASH_TYPE, objectiveIdOf } from '../src/lib/registry/core.mjs';

// Valid P2PK address of the public BIP-39 test mnemonic's first key (no real funds).
const ADDRESS = ErgoAddress.fromPublicKey('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').encode();
const TOKEN = 'b'.repeat(64);
const OBJ = objectiveIdOf('f=1');
const SVC = `${HASH_TYPE}:${'1'.repeat(64)}`;
const coll = (bytes) => SColl(SByte, bytes).toHex();
const utf8 = (s) => new TextEncoder().encode(s);

// Fleet checks that boxId is the real hash of the box, so compute it.
const withId = (b) => {
  const eip12 = {
    ...b,
    value: String(b.value),
    assets: b.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
    additionalRegisters: Object.fromEntries(Object.entries(b.additionalRegisters).map(([k, v]) => [k, v.serializedValue]))
  };
  return { ...b, boxId: hex.encode(blake2b256(serializeBox(eip12).toBytes())) };
};

const reserveRaw = () => ({
  boxId: '',
  value: 10000000,
  ergoTree: REPUTATION_ERGO_TREE,
  creationHeight: 800000,
  assets: [{ tokenId: TOKEN, amount: 1000 }],
  additionalRegisters: {
    R4: { serializedValue: coll(hex.decode('d'.repeat(64))) },
    R5: { serializedValue: coll(hex.decode(TOKEN)) },
    R6: { serializedValue: SPair(SBool(false), SBool(false)).toHex() },
    R7: { serializedValue: coll(hex.decode(ErgoAddress.fromBase58(ADDRESS).ergoTree)) },
    R8: { serializedValue: SBool(true).toHex() },
    R9: { serializedValue: coll(new Uint8Array()) }
  },
  index: 0,
  transactionId: 'c'.repeat(64)
});
const reserve = () => withId(reserveRaw());
const MAIN = reserve().boxId;
const utxo = () =>
  withId({
    boxId: '',
    value: 50000000,
    ergoTree: ErgoAddress.fromBase58(ADDRESS).ergoTree,
    creationHeight: 800000,
    assets: [],
    additionalRegisters: {},
    index: 1,
    transactionId: '1'.repeat(64)
  });

const savedEnv = { ...process.env };
const originalFetch = globalThis.fetch;
let urls;
beforeEach(() => {
  delete process.env.WALLET_SEED;
  process.env.CELAUT_REPUTATION_WRITES = '1';
  urls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    urls.push({ u, method: init?.method || 'GET' });
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (u.includes('/boxes/unspent/byAddress/')) return ok({ items: [utxo()] });
    if (u.includes('/networkState')) return ok({ height: 800100 });
    if (u.includes(`/boxes/${MAIN}`)) return ok(reserve());
    throw new Error('unexpected request ' + u);
  };
});
afterEach(() => {
  process.env = { ...savedEnv };
  globalThis.fetch = originalFetch;
});

describe('external signing with the real builder', () => {
  it('createCoverage returns an unsigned EIP-12 transaction of the new layout and broadcasts nothing', async () => {
    const out = await createCoverage({ mainBoxId: MAIN, address: ADDRESS, objectiveId: OBJ, serviceId: SVC });
    expect(out.mode).to.equal('external');
    expect(out.submitted).to.equal(false);
    const tx = out.unsignedTransaction;
    expect(tx.inputs.length).to.equal(2);
    expect(tx.inputs[0].boxId).to.equal(MAIN);
    for (const i of tx.inputs) expect(i.spendingProof).to.equal(undefined);
    // No data input: the new contract has no Type NFT.
    expect(tx.dataInputs).to.deep.equal([]);

    const [rest, opinion] = tx.outputs;
    expect(rest.ergoTree).to.equal(REPUTATION_ERGO_TREE);
    expect(rest.assets).to.deep.equal([{ tokenId: TOKEN, amount: '999' }]);
    expect(rest.additionalRegisters).to.deep.equal(reserve().additionalRegisters && Object.fromEntries(
      Object.entries(reserve().additionalRegisters).map(([k, v]) => [k, v.serializedValue])
    ));

    expect(opinion.ergoTree).to.equal(REPUTATION_ERGO_TREE);
    expect(opinion.assets).to.deep.equal([{ tokenId: TOKEN, amount: '1' }]);
    const r = opinion.additionalRegisters;
    expect(r.R4).to.equal(coll(hex.decode(OPINION_TYPES['objective-coverage'].r4Hex)));
    expect(r.R5).to.equal(coll(utf8(OBJ)));
    expect(r.R6).to.equal(SPair(SBool(true), SBool(false)).toHex());
    expect(r.R7).to.equal(coll(hex.decode(ErgoAddress.fromBase58(ADDRESS).ergoTree)));
    expect(r.R8).to.equal(SBool(true).toHex());
    expect(r.R9).to.equal(coll(utf8(SVC)));
    // read-only network use: no POST (nothing sent to a node)
    expect(urls.every((x) => x.method === 'GET')).to.equal(true);
  });

  it('a large result goes in mode id: R6 = (true, true), R9 = the digest, and the content is returned', async () => {
    const out = await createResult({
      mainBoxId: MAIN,
      address: ADDRESS,
      benchmarkId: `${HASH_TYPE}:${'c'.repeat(64)}`,
      serviceId: SVC,
      data: Array.from({ length: 400 }, () => ({ caseMeta: [1, 2], metricsValues: [3] })),
      timestamp: 1
    });
    const r = out.unsignedTransaction.outputs[1].additionalRegisters;
    expect(r.R6).to.equal(SPair(SBool(true), SBool(true)).toHex());
    const content = hex.decode(out.published.contentHex);
    expect(r.R9).to.equal(coll(blake2b256(content)));
    expect(out.published.mode).to.equal('id');
  });

  it('writes are off without CELAUT_REPUTATION_WRITES', async () => {
    delete process.env.CELAUT_REPUTATION_WRITES;
    await expect(createCoverage({ mainBoxId: MAIN, address: ADDRESS, objectiveId: OBJ, serviceId: SVC })).rejects.toThrow(
      /off/
    );
  });
});
