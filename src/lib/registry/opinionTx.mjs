// @ts-nocheck — plain ESM, shared by the web app (ergoProvider.ts) and the MCP server
// (mcp/publish.mjs).
/**
 * Publish an opinion plan (a core `build*Opinion` result) with `create_opinion_with_signer` of
 * sigma-reputation-system. The library writes the registers of the reputation proof contract, so the
 * registry keeps no transaction code of its own for the contract. This module only:
 *
 *   - checks the reserve box that the opinion takes its tokens from (`parseReserveBox`);
 *   - gives the library the content as it wants it, and the mode and the content store
 *     (`contentMode` and `contentStore`);
 *   - for a content that is bytes and not text, uses `buildOpinionTransactionWithBytes`
 *     until `create_opinion` accepts bytes (see the end of this file).
 *
 * The signers (`NautilusSigner`, `SeedSigner`, `UnsignedSigner`) are those of the library.
 */
import {
  OutputBuilder,
  TransactionBuilder,
  ErgoAddress,
  RECOMMENDED_MIN_FEE_VALUE,
  SAFE_MIN_BOX_VALUE
} from '@fleet-sdk/core';
import { create_opinion_with_signer, encodeContent, NautilusSigner } from 'sigma-reputation-system/node';
import { REPUTATION_ERGO_TREE, opinionRegisters, hexToBytes, bytesToHex, utf8Bytes } from './core.mjs';

export { NautilusSigner };

/** The registers of a box, as serialized hex (Explorer and node boxes). */
function serializedRegisters(box) {
  const out = {};
  for (const [k, v] of Object.entries(box?.additionalRegisters || {})) {
    out[k] = typeof v === 'string' ? v : v?.serializedValue;
  }
  return out;
}

/**
 * Check the reserve box (the box whose R5 is its proof token id) that an opinion takes its
 * tokens from, and give it as the `main_box` of the library: `{ token_id, box }`, with the box in
 * EIP-12 shape (string amounts, serialized registers).
 */
export function parseReserveBox(box) {
  if (!box) throw new Error('No reserve box.');
  if (box.ergoTree !== REPUTATION_ERGO_TREE) {
    throw new Error(`Box ${box.boxId} is not a box of the reputation proof contract (another ErgoTree, for example the old contract).`);
  }
  const tokenId = box.assets?.[0]?.tokenId;
  if (!tokenId) throw new Error(`Box ${box.boxId} holds no proof token.`);
  const regs = serializedRegisters(box);
  const r5 = regs.R5;
  if (!r5 || !r5.toLowerCase().endsWith(tokenId.toLowerCase())) {
    throw new Error(`Box ${box.boxId} is not a reserve box: its R5 is not its proof token id.`);
  }
  // R6 must be (locked, (object_digest, content_digest)): the owner path of the script reads it.
  if (!regs.R6 || !regs.R6.startsWith('3d55')) {
    throw new Error(`Box ${box.boxId} has no R6 (locked, (object_digest, content_digest)); the owner cannot spend it through the script.`);
  }
  return {
    token_id: tokenId,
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

/** A content store that keeps nothing: the publisher makes the bytes available (see `contentStore.ts`). */
export const NO_CONTENT_STORE = Object.freeze({
  publish: async () => {},
  resolve: async () => null
});

/** The text of bytes that are exactly UTF-8 (the same bytes come back from the text), or undefined. */
function exactText(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return text;
  } catch {
    return undefined;
  }
}

let libraryTakesBytes;
/** True if `create_opinion` of the library writes a content that is a Uint8Array as its exact bytes. */
async function libraryAcceptsBytes() {
  if (libraryTakesBytes === undefined) {
    const probe = new Uint8Array([0xff, 0xc0, 0x00, 0x80]);
    try {
      const e = await encodeContent(probe, { content_mode: 'inline' });
      libraryTakesBytes = e.content.length === probe.length && e.content.every((b, j) => b === probe[j]);
    } catch {
      libraryTakesBytes = false;
    }
  }
  return libraryTakesBytes;
}

/**
 * Build (not sign) the transaction of an opinion, and give it to the signer (sign and submit, or
 * return it unsigned: see the signer). `mainBox` comes from `parseReserveBox`. `tokenAmount` is the
 * weight of the opinion. `contentStore` is where a content in mode id goes (default: none).
 * It returns the `SignerResult` of the signer.
 */
export async function publishOpinionWithSigner(signer, explorerUri, mainBox, plan, tokenAmount = 1, { contentStore } = {}) {
  const amount = BigInt(tokenAmount);
  if (amount <= 0n) throw new Error('tokenAmount must be more than 0.');
  const have = BigInt(mainBox.box.assets[0].amount);
  if (have <= amount) {
    throw new Error(`The reserve box holds ${have} proof tokens: keep at least one in it, and give a smaller tokenAmount (${amount}).`);
  }
  const options = { content_mode: plan.contentMode, content_store: contentStore ?? NO_CONTENT_STORE };
  const text = exactText(plan.content);
  if (text !== undefined && utf8Bytes(text).length === plan.content.length) {
    return create_opinion_with_signer(signer, explorerUri, Number(amount), plan.r4, plan.object, plan.positive, text, plan.locked, mainBox, options);
  }
  if (await libraryAcceptsBytes()) {
    return create_opinion_with_signer(signer, explorerUri, Number(amount), plan.r4, plan.object, plan.positive, plan.content, plan.locked, mainBox, options);
  }
  return signer.finalize(await buildOpinionTransactionWithBytes(signer, mainBox, plan, amount, options));
}

// ── Content that is bytes ─────────────────────────────────────────────────────────
//
// Three types of the registry have a content that is not text: objective-coverage and
// benchmark-runner (Hash.type then Hash.value of a Service) and service-data (a serialized
// Service). `create_opinion` of sigma-reputation-system takes the content as `object | string | null`
// and writes it as JSON or as UTF-8, so it cannot write these bytes. Until it takes a
// Uint8Array, this function builds the same transaction with the same registers: it is the
// `create_opinion` of the library for a content of bytes. `libraryAcceptsBytes` tells when the
// library can do it, and then this function is not used any more: delete it.

/** Build (not sign) the transaction of an opinion whose content is bytes. */
export async function buildOpinionTransactionWithBytes(signer, mainBox, plan, amount, options) {
  const changeAddress = await signer.getChangeAddress();
  if (!changeAddress) throw new Error("Could not get the creator's address from the wallet.");
  const owner = ErgoAddress.fromBase58(changeAddress);
  const utxos = await signer.getUtxos();
  const height = await signer.getCurrentHeight();

  // R9 is the content, or its digest in mode id: the same rule as encodeContent of the library.
  if (plan.mode === 'id') await (options.content_store ?? NO_CONTENT_STORE).publish(plan.content, bytesToHex(plan.r9));
  const tokens = mainBox.box.assets;
  const rest = BigInt(tokens[0].amount) - amount;
  const reserveOut = new OutputBuilder(mainBox.box.value, REPUTATION_ERGO_TREE)
    .addTokens([{ tokenId: mainBox.token_id, amount: rest.toString() }, ...tokens.slice(1)])
    .setAdditionalRegisters(mainBox.box.additionalRegisters);
  const opinionOut = new OutputBuilder(BigInt(SAFE_MIN_BOX_VALUE), REPUTATION_ERGO_TREE)
    .addTokens({ tokenId: mainBox.token_id, amount: amount.toString() })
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
  return new TransactionBuilder(height)
    .from([mainBox.box, ...utxos])
    .to([reserveOut, opinionOut])
    .sendChangeTo(owner)
    .payFee(RECOMMENDED_MIN_FEE_VALUE)
    .build();
}
