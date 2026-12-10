/**
 * Celaut Registry MCP — publish (state-mutating) surface.
 *
 * Creates on-chain reputation opinions (Objective / Coverage / Benchmark /
 * Result). It repeats nothing from `src/`:
 *   - WHAT goes on chain (Type NFT, R5 pointer, R9 content) comes from the
 *     `build*Opinion` functions of `src/lib/registry/core.mjs`, the same ones the
 *     web app (`ergoProvider.ts`) uses.
 *   - HOW the transaction is built and signed comes from `reputation-system/node`
 *     (`create_opinion_with_signer`, `SeedSigner`, `UnsignedSigner`, Fleet SDK).
 *
 * Two signing modes, picked by the environment:
 *
 *   1. Internal. `WALLET_SEED` (BIP-39 mnemonic of the user's wallet) is set: the
 *      transaction is signed with that wallet through Fleet SDK and submitted to
 *      the node. Optional: `WALLET_SEED_PASSWORD` (BIP-39 passphrase),
 *      `WALLET_ADDRESS_INDEX` (default 0), `CELAUT_NODE_URI` (default
 *      http://localhost:9053).
 *
 *   2. External. `WALLET_SEED` is NOT set: the transaction is built but not
 *      signed, and returned as an unsigned EIP-12 transaction. The funding
 *      address is the `address` argument of the tool, or `WALLET_ADDRESS`. Sign
 *      it outside (for example `nodo sign ...`, Nautilus, ErgoPay) and give the
 *      signed transaction to `submit_signed_transaction`.
 */

import {
  SeedSigner,
  UnsignedSigner,
  create_opinion_with_signer,
  convertToRPBox
} from 'reputation-system/node';
import {
  DEFAULT_EXPLORER_API,
  isHexId,
  SERVICE_DATA_TYPE_ID,
  SERVICE_METADATA_TYPE_ID,
  buildObjectiveOpinion,
  buildCoverageOpinion,
  buildBenchmarkOpinion,
  buildResultOpinion
} from '../src/lib/registry/core.mjs';

// Created opinions are locked: each entity can be referenced by another, and an
// update would change its box id (its identity). Mirrors src/lib/ergoProvider.ts.
const LOCKED = true;

const DEFAULT_NODE_URI = 'http://localhost:9053';

/** Which signing mode the environment selects. */
export function signingMode() {
  return process.env.WALLET_SEED ? 'internal' : 'external';
}

/**
 * Build the Signer for the current mode.
 * @param {string} [address] funding P2PK address (external mode only).
 */
export function makeSigner(address) {
  if (signingMode() === 'internal') {
    return new SeedSigner({
      mnemonic: process.env.WALLET_SEED,
      password: process.env.WALLET_SEED_PASSWORD,
      addressIndex: process.env.WALLET_ADDRESS_INDEX ? Number(process.env.WALLET_ADDRESS_INDEX) : 0,
      explorerUri: DEFAULT_EXPLORER_API,
      nodeUri: process.env.CELAUT_NODE_URI
    });
  }
  const from = address || process.env.WALLET_ADDRESS;
  if (!from) {
    throw new Error(
      'External signing needs the funding address: pass `address` or set WALLET_ADDRESS. (Or set WALLET_SEED to sign internally.)'
    );
  }
  return new UnsignedSigner({ address: from, explorerUri: DEFAULT_EXPLORER_API });
}

/**
 * Fetch a reputation-proof box by id and shape it into the RPBox (`main_box`)
 * that `create_opinion` consumes (reputation-system's own `convertToRPBox`).
 */
export async function fetchMainBox(mainBoxId) {
  if (!/^[0-9a-fA-F]{64}$/.test(mainBoxId || '')) {
    throw new Error(`mainBoxId must be a 64-char hex box id (got: ${mainBoxId}).`);
  }
  const res = await fetch(`${DEFAULT_EXPLORER_API}/api/v1/boxes/${mainBoxId}`);
  if (!res.ok) throw new Error(`Failed to fetch main box ${mainBoxId}: HTTP ${res.status}`);
  const box = await res.json();

  const reputationTokenId = box?.assets?.[0]?.tokenId;
  if (!reputationTokenId) {
    throw new Error(`Box ${mainBoxId} holds no reputation token; not a valid main box.`);
  }
  const rpbox = convertToRPBox(box, reputationTokenId, new Map());
  if (!rpbox) throw new Error(`Box ${mainBoxId} is not a reputation proof box.`);
  // Fleet's `.from()` wants EIP-12 string amounts.
  rpbox.box.value = String(rpbox.box.value);
  rpbox.box.assets = rpbox.box.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) }));
  return rpbox;
}

/** Normalize a SignerResult into an MCP-friendly payload. */
function describeResult(result) {
  if (result.kind === 'submitted') {
    return { mode: 'internal', submitted: true, txId: result.txId };
  }
  return {
    mode: 'external',
    submitted: false,
    unsignedTransaction: result.transaction,
    note:
      'Transaction built but NOT signed or broadcast. Sign it outside this server ' +
      '(e.g. `nodo sign ...`, Nautilus, ErgoPay), then call submit_signed_transaction ' +
      'with the signed transaction.'
  };
}

async function publishOpinion({ typeNftId, objectPointer, content }, input) {
  if (!isHexId(typeNftId)) {
    throw new Error(
      `Type NFT id is still a placeholder (${typeNftId}); mint it and set it in src/lib/registry/core.mjs.`
    );
  }
  const signer = makeSigner(input.address);
  const main_box = await fetchMainBox(input.mainBoxId);
  const result = await create_opinion_with_signer(
    signer,
    DEFAULT_EXPLORER_API,
    input.tokenAmount ?? 1,
    typeNftId,
    objectPointer,
    true, // polarization (positive)
    content,
    LOCKED,
    main_box
  );
  return describeResult(result);
}

export const createObjective = (input) => publishOpinion(buildObjectiveOpinion(input), input);
export const createCoverage = (input) => publishOpinion(buildCoverageOpinion(input), input);
export const createBenchmark = (input) => publishOpinion(buildBenchmarkOpinion(input), input);
export const createResult = (input) => publishOpinion(buildResultOpinion(input), input);

// Service info: R5 = service id, R9 = the spec fragment (object) OR a blake2b
// hash string pointing at the content in `sources`; passed through verbatim.
const serviceInfo = (typeNftId) => (input) =>
  publishOpinion({ typeNftId, objectPointer: input.serviceId, content: input.content }, input);
export const createServiceData = serviceInfo(SERVICE_DATA_TYPE_ID);
export const createServiceMetadata = serviceInfo(SERVICE_METADATA_TYPE_ID);

/**
 * External mode, second step: broadcast a transaction signed outside. It does
 * not need a key; it only posts the signed transaction to the Ergo node.
 * @param {{ signedTransaction: object|string }} input
 */
export async function submitSignedTransaction({ signedTransaction }) {
  let tx = signedTransaction;
  if (typeof tx === 'string') {
    try {
      tx = JSON.parse(tx);
    } catch {
      throw new Error('signedTransaction must be a JSON object (or a JSON string).');
    }
  }
  if (!tx || typeof tx !== 'object' || !Array.isArray(tx.inputs) || !Array.isArray(tx.outputs)) {
    throw new Error('signedTransaction must have `inputs` and `outputs`.');
  }
  if (!tx.inputs.length || tx.inputs.some((i) => !i?.spendingProof)) {
    throw new Error('Transaction is not signed: every input needs a `spendingProof`.');
  }
  const nodeUri = process.env.CELAUT_NODE_URI || DEFAULT_NODE_URI;
  const res = await fetch(`${nodeUri}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(tx)
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Node rejected transaction: HTTP ${res.status} ${detail}`);
  }
  const txId = await res.json();
  return { submitted: true, txId };
}
