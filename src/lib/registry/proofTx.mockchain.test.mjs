/**
 * The transactions of src/lib/registry/proofTx.mjs pass the script of the new reputation
 * contract (the ErgoTree of descriptors/contracts/reputation/ergo-reputation-proof.descriptor),
 * on a @fleet-sdk/mock-chain. Nothing goes to a network.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockChain } from '@fleet-sdk/mock-chain';
import { SAFE_MIN_BOX_VALUE } from '@fleet-sdk/core';
import { SColl, SByte, SPair, SBool } from '@fleet-sdk/serializer';
import { hex } from '@fleet-sdk/crypto';
import { REPUTATION_ERGO_TREE, HASH_TYPE, objectiveIdOf, buildCoverageOpinion, buildResultOpinion } from './core.mjs';
import { buildOpinionTransaction, parseReserveBox } from './proofTx.mjs';

const SVC = `${HASH_TYPE}:${'1'.repeat(64)}`;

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
      R4: SColl(SByte, hex.decode('cd'.repeat(32))).toHex(),
      R5: SColl(SByte, hex.decode(tokenId)).toHex(),
      R6: SPair(SBool(false), SBool(false)).toHex(),
      R7: SColl(SByte, hex.decode(owner.address.ergoTree)).toHex(),
      R8: SBool(true).toHex(),
      R9: SColl(SByte, new Uint8Array()).toHex()
    }
  });
  const box = proof.utxos.toArray()[0];
  const reserve = parseReserveBox({ ...box, value: String(box.value), assets: box.assets.map((a) => ({ ...a, amount: String(a.amount) })) });
  const signer = {
    getChangeAddress: async () => owner.address.encode(),
    getUtxos: async () => owner.utxos.toArray(),
    getCurrentHeight: async () => chain.height
  };
  return { chain, owner, reserve, signer };
}

const saved = process.env.CELAUT_REPUTATION_WRITES;
beforeEach(() => {
  process.env.CELAUT_REPUTATION_WRITES = '1';
});
afterEach(() => {
  if (saved === undefined) delete process.env.CELAUT_REPUTATION_WRITES;
  else process.env.CELAUT_REPUTATION_WRITES = saved;
});

describe('the new contract accepts the registry transactions (mock chain)', () => {
  it('an inline objective-coverage opinion', async () => {
    const { chain, owner, reserve, signer } = setup();
    const tx = await buildOpinionTransaction(signer, reserve, buildCoverageOpinion({ objectiveId: objectiveIdOf('f'), serviceId: SVC }), 10);
    expect(chain.execute(tx, { signers: [owner], throw: false })).toBe(true);
  });

  it('a result in mode id', async () => {
    const { chain, owner, reserve, signer } = setup();
    const plan = buildResultOpinion(
      { benchmarkId: `${HASH_TYPE}:${'c'.repeat(64)}`, serviceId: SVC, data: [], timestamp: 1 },
      { mode: 'id' }
    );
    const tx = await buildOpinionTransaction(signer, reserve, plan, 1);
    expect(chain.execute(tx, { signers: [owner], throw: false })).toBe(true);
  });

  it('another party cannot spend the reserve box', async () => {
    const { chain, reserve } = setup();
    const other = chain.newParty('Other');
    other.addBalance({ nanoergs: 100_000_000n });
    const signer = {
      getChangeAddress: async () => other.address.encode(),
      getUtxos: async () => other.utxos.toArray(),
      getCurrentHeight: async () => chain.height
    };
    const tx = await buildOpinionTransaction(signer, reserve, buildCoverageOpinion({ objectiveId: objectiveIdOf('f'), serviceId: SVC }), 1);
    expect(chain.execute(tx, { signers: [other], throw: false })).toBe(false);
  });
});
