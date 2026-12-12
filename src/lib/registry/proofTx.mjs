// @ts-nocheck — plain ESM, shared by the web app (ergoProvider.ts, profileBootstrap.ts)
// and the MCP server (mcp/publish.mjs).
/**
 * Adapter: build the transactions of the NEW reputation proof contract with Fleet SDK.
 *
 * This module was written when the lock of `reputation-system` was older than the
 * library's move to the new contract. reputation-system cffb976 and later writes the
 * new layout too (create_opinion with type_id, R6 as a pair). It still encodes R5 with
 * hexOrUtf8ToBytes (reputation-systems/reputation-system#19). This module writes the layout of nodo
 * contract/descriptors/contracts/reputation/ergo-reputation-proof.descriptor and
 * uses no data input. It uses only the Signer interface of the library
 * (getChangeAddress, getUtxos, getCurrentHeight, finalize), which does not depend on
 * the contract. When the library writes the new layout, replace this module with it.
 *
 * Writes are OFF by default. nodo contract/TODO.md section 4: nobody writes boxes of
 * the new contract until the authors of reputation-systems accept the script. Set
 * CELAUT_REPUTATION_WRITES=1 (Node), or globalThis.CELAUT_REPUTATION_WRITES = true
 * (browser), only for testnet or a mock chain.
 */
import {
  OutputBuilder,
  TransactionBuilder,
  ErgoAddress,
  RECOMMENDED_MIN_FEE_VALUE,
  SAFE_MIN_BOX_VALUE,
  estimateMinBoxValue
} from '@fleet-sdk/core';
import { SColl, SByte, SBool, SPair } from '@fleet-sdk/serializer';
import {
  REPUTATION_ERGO_TREE,
  opinionRegisters,
  hexToBytes,
  bytesToHex
} from './core.mjs';

/** The registers of a box, as serialized hex (Explorer and node boxes). */
function serializedRegisters(box) {
  const out = {};
  for (const [k, v] of Object.entries(box?.additionalRegisters || {})) {
    out[k] = typeof v === 'string' ? v : v?.serializedValue;
  }
  return out;
}

/** True if the writes of the new contract are on (see the header of this module). */
export function writesEnabled() {
  const env = typeof process !== 'undefined' && process.env ? process.env.CELAUT_REPUTATION_WRITES : undefined;
  return env === '1' || env === 'true' || globalThis.CELAUT_REPUTATION_WRITES === true;
}

export function assertWritesEnabled() {
  if (!writesEnabled()) {
    throw new Error(
      'Writes of the new reputation contract are off: the script is not accepted by the ' +
        'reputation-systems authors yet (nodo contract/TODO.md section 4). Set ' +
        'CELAUT_REPUTATION_WRITES=1 only for testnet or a mock chain.'
    );
  }
}

/**
 * Parse the reserve box (the box whose R5 is its proof token id) that an opinion takes
 * its tokens from. Returns the box in EIP-12 shape (string amounts, serialized registers).
 */
export function parseReserveBox(box) {
  if (!box) throw new Error('No reserve box.');
  if (box.ergoTree !== REPUTATION_ERGO_TREE) {
    throw new Error(`Box ${box.boxId} is not a box of the new reputation contract (another ErgoTree, for example the old contract).`);
  }
  const tokenId = box.assets?.[0]?.tokenId;
  if (!tokenId) throw new Error(`Box ${box.boxId} holds no proof token.`);
  const regs = serializedRegisters(box);
  const r5 = regs.R5;
  if (!r5 || !r5.toLowerCase().endsWith(tokenId.toLowerCase())) {
    throw new Error(`Box ${box.boxId} is not a reserve box: its R5 is not its proof token id.`);
  }
  // R6 must be the pair (locked, id): the owner path of the script reads it as a pair.
  if (!regs.R6 || !regs.R6.startsWith('55')) {
    throw new Error(`Box ${box.boxId} has no R6 pair (locked, id); the owner cannot spend it through the new script.`);
  }
  return {
    tokenId,
    box: {
      boxId: box.boxId,
      transactionId: box.transactionId,
      index: box.index,
      value: String(box.value),
      ergoTree: box.ergoTree,
      creationHeight: box.creationHeight,
      assets: box.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
      additionalRegisters: regs
    }
  };
}

/**
 * Build (not sign) the transaction that moves `tokenAmount` proof tokens from the
 * reserve box to a new opinion box with the parts of `plan` (a core build*Opinion result).
 */
export async function buildOpinionTransaction(signer, reserve, plan, tokenAmount = 1) {
  assertWritesEnabled();
  const changeAddress = await signer.getChangeAddress();
  if (!changeAddress) throw new Error("Could not get the creator's address from the wallet.");
  const owner = ErgoAddress.fromBase58(changeAddress);
  const utxos = await signer.getUtxos();
  const height = await signer.getCurrentHeight();

  const amount = BigInt(tokenAmount);
  if (amount <= 0n) throw new Error('tokenAmount must be more than 0.');
  const tokens = reserve.box.assets;
  const have = BigInt(tokens[0].amount);
  if (have < amount) throw new Error(`The reserve box holds ${have} proof tokens, less than ${amount}.`);

  const outputs = [];
  const rest = have - amount;
  if (rest <= 0n) {
    throw new Error('Keep at least one proof token in the reserve box: give a smaller tokenAmount.');
  }
  const reserveOut = new OutputBuilder(reserve.box.value, REPUTATION_ERGO_TREE).setAdditionalRegisters(
    reserve.box.additionalRegisters
  );
  reserveOut.addTokens({ tokenId: reserve.tokenId, amount: rest.toString() });
  const others = tokens.slice(1);
  if (others.length) reserveOut.addTokens(others);
  outputs.push(reserveOut);

  // The value of the box is the minimum for its size (360 nanoERG a byte).
  const opinionOut = new OutputBuilder(estimateMinBoxValue(), REPUTATION_ERGO_TREE)
    .addTokens({ tokenId: reserve.tokenId, amount: amount.toString() })
    .setAdditionalRegisters(
      opinionRegisters({
        r4: plan.r4,
        object: plan.object,
        locked: plan.locked,
        mode: plan.mode,
        ownerPropositionBytes: hexToBytes(owner.ergoTree),
        positive: plan.positive,
        r9: plan.r9
      })
    );
  outputs.push(opinionOut);

  return new TransactionBuilder(height)
    .from([reserve.box, ...utxos])
    .to(outputs)
    .sendChangeTo(owner)
    .payFee(RECOMMENDED_MIN_FEE_VALUE)
    .build();
}

/** Build the opinion transaction and finalize it through the signer (sign + submit, or unsigned). */
export async function publishOpinionWithSigner(signer, reserve, plan, tokenAmount = 1) {
  const built = await buildOpinionTransaction(signer, reserve, plan, tokenAmount);
  return signer.finalize(built);
}

/**
 * Build (not sign) the transaction that mints a new proof: one reserve box with the
 * whole supply, R5 = the new token id (the id of the first input), R6 = (false, false).
 * `r4Hex` is required: the contract needs an R4 on the reserve box, and which R4 a
 * proof made from the registry uses is an open question (nodo writes the celaut-node R4).
 */
/**
 * @param {any} signer
 * @param {{ totalSupply?: number, r4Hex?: string, content?: string | Uint8Array, sacrificeErg?: bigint }} [options]
 */
export async function buildReserveTransaction(signer, { totalSupply = 1, r4Hex, content, sacrificeErg = 0n } = {}) {
  assertWritesEnabled();
  if (!r4Hex || !hexToBytes(r4Hex) || r4Hex.length !== 64) {
    throw new Error('A reserve box needs an R4 (32 bytes): the R4 of a registry proof is not decided yet.');
  }
  const changeAddress = await signer.getChangeAddress();
  const owner = ErgoAddress.fromBase58(changeAddress);
  const utxos = await signer.getUtxos();
  if (!utxos.length) throw new Error('The wallet has no box to spend.');
  const height = await signer.getCurrentHeight();
  const tokenId = utxos[0].boxId;
  const r9 = content instanceof Uint8Array ? content : new TextEncoder().encode(content ?? '');
  const out = new OutputBuilder(BigInt(SAFE_MIN_BOX_VALUE) + BigInt(sacrificeErg), REPUTATION_ERGO_TREE)
    .mintToken({ amount: BigInt(totalSupply).toString(), name: 'Reputation Proof Token' })
    .setAdditionalRegisters({
      R4: SColl(SByte, hexToBytes(r4Hex)).toHex(),
      R5: SColl(SByte, hexToBytes(tokenId)).toHex(),
      R6: SPair(SBool(false), SBool(false)).toHex(),
      R7: SColl(SByte, hexToBytes(owner.ergoTree)).toHex(),
      R8: SBool(true).toHex(),
      R9: SColl(SByte, r9).toHex()
    });
  return new TransactionBuilder(height)
    .from(utxos)
    .to(out)
    .sendChangeTo(owner)
    .payFee(RECOMMENDED_MIN_FEE_VALUE)
    .build();
}

/**
 * A Signer over the browser wallet (EIP-12, the global `ergo` of Nautilus). The same four
 * methods as the library's NautilusSigner; it does not depend on any contract.
 */
export const nautilusSigner = {
  async getChangeAddress() {
    const addr = await globalThis.ergo.get_change_address();
    if (!addr) throw new Error("Could not get the creator's address from the wallet.");
    return addr;
  },
  getUtxos: () => globalThis.ergo.get_utxos(),
  getCurrentHeight: () => globalThis.ergo.get_current_height(),
  async finalize(builtTx) {
    const signed = await globalThis.ergo.sign_tx(builtTx.toEIP12Object());
    const txId = await globalThis.ergo.submit_tx(signed);
    return { kind: 'submitted', txId };
  }
};

export { bytesToHex };
