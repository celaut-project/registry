/**
 * End-to-end test of the EXTERNAL signing path with the REAL
 * `create_opinion_with_signer` and the REAL `UnsignedSigner` (reputation-system
 * and Fleet SDK build the transaction). Only the network is mocked: `fetch`
 * answers the explorer calls from in-memory data. Nothing is signed or
 * broadcast. (The other test file mocks `create_opinion_with_signer`.)
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { ErgoAddress } from '@fleet-sdk/core';
import { serializeBox } from '@fleet-sdk/serializer';
import { blake2b256, hex } from '@fleet-sdk/crypto';
import { createCoverage } from './publish.mjs';
import { COVERAGE_TYPE_ID } from '../src/lib/registry/core.mjs';

// Valid P2PK address of the public BIP-39 test mnemonic's first key (no real funds).
const ADDRESS = ErgoAddress.fromPublicKey('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').encode();
const TOKEN = 'b'.repeat(64);
const TYPE_NFT = 'd'.repeat(64);
const hexColl = (hex) => '0e' + (hex.length / 2).toString(16).padStart(2, '0') + hex;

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

const mainBoxRaw = () => ({
  boxId: '',
  value: 10000000,
  ergoTree: ErgoAddress.fromBase58(ADDRESS).ergoTree,
  creationHeight: 800000,
  assets: [{ tokenId: TOKEN, amount: 1000 }],
  additionalRegisters: {
    R4: { serializedValue: hexColl(TYPE_NFT) },
    R5: { serializedValue: hexColl(TOKEN) },
    R6: { serializedValue: '0400' },
    R7: { serializedValue: hexColl('00') },
    R8: { serializedValue: '0401' }
  },
  index: 0,
  transactionId: 'c'.repeat(64)
});
const mainBox = () => withId(mainBoxRaw());
const MAIN = mainBox().boxId;
const utxo = () => withId({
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
  urls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    urls.push({ u, method: init?.method || 'GET' });
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (u.includes('/boxes/unspent/byAddress/')) return ok({ items: [utxo()] });
    if (u.includes('/networkState')) return ok({ height: 800100 });
    if (u.includes('/boxes/byTokenId/')) return ok({ items: [] });
    if (u.includes(`/boxes/${MAIN}`)) return ok(mainBox());
    throw new Error('unexpected request ' + u);
  };
});
afterEach(() => {
  process.env = { ...savedEnv };
  globalThis.fetch = originalFetch;
});

describe('external signing with the real builder (no mocks of the library)', () => {
  it('createCoverage returns a real unsigned EIP-12 transaction and broadcasts nothing', async () => {
    const out = await createCoverage({ mainBoxId: MAIN, address: ADDRESS, objectiveBoxId: 'f'.repeat(64), serviceId: 's1' });
    expect(out.mode).to.equal('external');
    expect(out.submitted).to.equal(false);
    const tx = out.unsignedTransaction;
    expect(tx.inputs.length).to.equal(2);
    expect(tx.inputs[0].boxId).to.equal(MAIN);
    // unsigned: no spending proofs
    for (const i of tx.inputs) expect(i.spendingProof).to.equal(undefined);
    // main box output + opinion box output + fee + change
    expect(tx.outputs.length).to.be.greaterThanOrEqual(3);
    const opinion = tx.outputs[1];
    expect(opinion.additionalRegisters.R4).to.equal(hexColl(COVERAGE_TYPE_ID));
    expect(opinion.additionalRegisters.R5).to.equal(hexColl('f'.repeat(64)));
    expect(opinion.assets[0].tokenId).to.equal(TOKEN);
    expect(opinion.assets[0].amount).to.equal('1');
    // read-only network use: no POST (nothing sent to a node)
    expect(urls.every((r) => r.method === 'GET')).to.equal(true);
  });
});
