/**
 * Celaut Registry MCP — publish (state-mutating) surface.
 *
 * Creates opinions of the new reputation proof layout (nodo
 * contract/descriptors/contracts/reputation/ergo-reputation-proof.descriptor):
 * R4 = the digest of the formal of the opinion type, R5 = the exact object bytes,
 * R6 = (locked, (object_digest, content_digest)), R9 = the content or its digest. It repeats nothing from `src/`:
 *   - WHAT goes on chain (R4, R5, R9, mode) comes from the `build*Opinion` functions
 *     of `src/lib/registry/core.mjs`, the same ones the web app (`ergoProvider.ts`) uses.
 *   - HOW the transaction is built comes from `sigma-reputation-system/node`
 *     (`create_opinion_with_signer`, through `src/lib/registry/opinionTx.mjs`), and so do
 *     the signers (`SeedSigner`, `UnsignedSigner`).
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

import { SeedSigner, UnsignedSigner } from 'sigma-reputation-system/node';
import {
  DEFAULT_EXPLORER_API,
  bytesToHex,
  buildObjectiveOpinion,
  buildCoverageOpinion,
  buildBenchmarkOpinion,
  buildResultOpinion,
  buildNetworkDefinitionOpinion,
  buildTrustFrameworkOpinion,
  buildServiceDataOpinion,
  buildServiceMetadataOpinion,
  buildSynonymOpinion,
  buildSubsetOpinion,
  buildArtifactOpinion,
  buildGenericOpinion
} from '../src/lib/registry/core.mjs';
import { parseReserveBox, publishOpinionWithSigner } from '../src/lib/registry/opinionTx.mjs';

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
 * Fetch the reserve box of a proof (R5 = its proof token id) by box id, and check that
 * it is a box of the new contract with an R6 (locked, (object_digest, content_digest)).
 */
export async function fetchMainBox(mainBoxId) {
  if (!/^[0-9a-fA-F]{64}$/.test(mainBoxId || '')) {
    throw new Error(`mainBoxId must be a 64-char hex box id (got: ${mainBoxId}).`);
  }
  const res = await fetch(`${DEFAULT_EXPLORER_API}/api/v1/boxes/${mainBoxId}`);
  if (!res.ok) throw new Error(`Failed to fetch main box ${mainBoxId}: HTTP ${res.status}`);
  return parseReserveBox(await res.json());
}

/** Normalize a SignerResult into an MCP-friendly payload, with what was published. */
function describeResult(result, plan) {
  const published = {
    type: plan.type,
    r4: plan.r4,
    objectHex: bytesToHex(plan.object),
    mode: plan.mode,
    positive: plan.positive,
    locked: plan.locked,
    contentDigest: plan.contentDigest,
    ...(plan.id ? { id: plan.id } : {}),
    // In mode id, R9 holds only the digest: the publisher must make these bytes
    // available by that digest (for example with a source-application file-source).
    ...(plan.mode === 'id' ? { contentHex: bytesToHex(plan.content) } : {})
  };
  if (result.kind === 'submitted') {
    return { mode: 'internal', submitted: true, txId: result.txId, published };
  }
  return {
    mode: 'external',
    submitted: false,
    unsignedTransaction: result.transaction,
    published,
    note:
      'Transaction built but NOT signed or broadcast. Sign it outside this server ' +
      '(e.g. `nodo sign ...`, Nautilus, ErgoPay), then call submit_signed_transaction ' +
      'with the signed transaction.'
  };
}

/** Publish one opinion plan (a core build*Opinion result). */
export async function publishOpinion(plan, input) {
  const signer = makeSigner(input.address);
  const reserve = await fetchMainBox(input.mainBoxId);
  const result = await publishOpinionWithSigner(signer, DEFAULT_EXPLORER_API, reserve, plan, input.tokenAmount ?? 1);
  return describeResult(result, plan);
}

const opts = (input) => ({
  positive: input.positive ?? true,
  locked: input.locked ?? true,
  ...(input.mode ? { mode: input.mode } : {})
});
const tool = (build) => async (input) => publishOpinion(build(input, opts(input)), input);

export const createObjective = tool(buildObjectiveOpinion);
export const createCoverage = tool(buildCoverageOpinion);
export const createBenchmark = tool(buildBenchmarkOpinion);
export const createResult = tool(buildResultOpinion);
export const createNetworkDefinition = tool(buildNetworkDefinitionOpinion);
export const createTrustFramework = tool(buildTrustFrameworkOpinion);
export const createServiceData = tool(buildServiceDataOpinion);
export const createServiceMetadata = tool(buildServiceMetadataOpinion);
export const createDescriptorSynonym = tool(buildSynonymOpinion);
export const createDescriptorSubset = tool(buildSubsetOpinion);
export const createObjectiveArtifact = tool(buildArtifactOpinion);

/**
 * A generic opinion of any registry type, for example a dispute: positive = false with
 * the same object and content as the opinion that it disputes.
 */
export const createOpinion = async (input) =>
  publishOpinion(
    buildGenericOpinion({
      type: input.type,
      object: input.object,
      content: input.content,
      hex: input.hex === true,
      positive: input.positive ?? false,
      locked: input.locked ?? true,
      mode: input.mode
    }),
    input
  );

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
