/**
 * Profile bootstrap + simple reputation helpers (per Josemi 2026-06-10).
 *
 *  - When the wallet first connects, check whether the user already has a
 *    reputation profile via `fetchAllUserProfiles`. If none, prompt them to
 *    create one (a reserve box of the new contract, see createReserve; an optional ERG sacrifice can be added
 *    to boost the profile's reputation right away).
 *  - Reputation surface is intentionally simple in this iteration: it is the
 *    total amount sacrificed against the profile_id (the token_id of the
 *    reputation proof that signed the entity). We expose that via
 *    `getProfileReputation(proof)` which delegates to `total_burned` from the
 *    reputation-system library.
 *
 * Author of each entity is its `profile_id` — derivable from the on-chain
 * box's token, so we do not carry it inline anymore.
 */

import {
  fetchAllUserProfiles,
  sacrifice_assets,
  total_burned,
  update_opinion,
  type ReputationProof,
  type RPBox,
  type TypeNFT,
} from 'reputation-system';
import { buildReserveTransaction, nautilusSigner } from './registry/proofTx.mjs';

/**
 * The R4 of a reserve box that the registry creates. The new contract needs an R4 on
 * every box, also on the reserve box (R5 = the proof token id). There is no Type NFT
 * any more, and which R4 a proof made from the registry uses is an open question (nodo
 * writes the R4 of its celaut-node type). Until it is decided, the registry does not
 * create proofs: null.
 */
export const RESERVE_R4_HEX: string | null = null;

/**
 * Returns the user's existing profiles, if any. Pass the current explorer URI.
 *
 * UPSTREAM: `fetchAllUserProfiles` of reputation-system reads the OLD contract. A
 * profile of the old contract cannot pay an opinion of the new one (its tokens and
 * ERG stay in the old ErgoTree). This needs the proof reader of the updated library.
 */
export async function getUserProfiles(
  explorerUri: string,
  types?: string[],
): Promise<ReputationProof[]> {
  return fetchAllUserProfiles(explorerUri, null, types, new Map<string, TypeNFT>());
}

/** Mint a new proof in the new contract: one reserve box, R5 = the new token id. */
async function createReserve(options: {
  totalSupply?: number;
  sacrificeErg?: bigint;
  content?: object | string | null;
}): Promise<string> {
  if (!RESERVE_R4_HEX) {
    throw new Error(
      'Creating a reputation proof is blocked: the R4 of a registry reserve box is not decided (see RESERVE_R4_HEX).'
    );
  }
  const content = options.content == null ? '' : typeof options.content === 'string' ? options.content : JSON.stringify(options.content);
  const built = await buildReserveTransaction(nautilusSigner, {
    totalSupply: options.totalSupply ?? 1,
    r4Hex: RESERVE_R4_HEX,
    content,
    sacrificeErg: options.sacrificeErg ?? 0n,
  });
  const result = await nautilusSigner.finalize(built);
  if (result.kind !== 'submitted' || !result.txId) throw new Error('Failed to create reputation profile.');
  return result.txId;
}

/**
 * Ensure the wallet has at least one reputation profile. If none exist, create
 * a new one with `totalSupply` tokens and optionally sacrifice ERG at mint time
 * to give the profile non-zero starting reputation.
 *
 * Returns the existing profile if found, otherwise the tx id of the new profile.
 */
export async function ensureUserProfile(
  explorerUri: string,
  options: {
    totalSupply?: number;
    sacrificeErg?: bigint;
    content?: object | string | null;
  } = {},
): Promise<{ status: 'existing'; profiles: ReputationProof[] } | { status: 'created'; txId: string }> {
  const profiles = await getUserProfiles(explorerUri);
  if (profiles.length > 0) {
    return { status: 'existing', profiles };
  }
  return { status: 'created', txId: await createReserve(options) };
}

/**
 * Sacrifice additional ERG against an existing profile box, increasing the
 * profile's reputation (= total burned against that profile_id).
 *
 * UPSTREAM: `sacrifice_assets` writes the OLD contract. The new contract has the same
 * public top-up path (same tokens and registers, more ERG); the updated library must
 * write it on the new ErgoTree.
 */
export async function boostProfileReputation(
  explorerUri: string,
  box: RPBox,
  ergAmount: bigint,
): Promise<string> {
  const txId = await sacrifice_assets(explorerUri, box, ergAmount);
  if (!txId) throw new Error('Sacrifice failed.');
  return txId;
}

/**
 * Create an ADDITIONAL reputation profile for a wallet that already has one.
 * Unlike `ensureUserProfile`, this never short-circuits on an existing profile —
 * it always mints a fresh reputation token (the card's "+ New" action).
 *
 * Returns the tx id of the new profile.
 */
export async function createAdditionalProfile(
  explorerUri: string,
  options: {
    totalSupply?: number;
    sacrificeErg?: bigint;
    content?: object | string | null;
  } = {},
): Promise<string> {
  void explorerUri;
  return createReserve(options);
}

/**
 * Rewrite the profile's self-defining R9 content (the "Profile Data" fields).
 *
 * UPSTREAM: `update_opinion` writes the OLD contract, and the profile data in R9 needs
 * an opinion type descriptor of reputation-system (nodo contract/TODO.md section 4).
 * The profile box is the self-pointing box; `update_opinion` recreates it with
 * the new content blob. `content` is the full, already-merged object/string.
 *
 * Returns the tx id of the update.
 */
export async function updateProfileContent(
  explorerUri: string,
  profileBox: RPBox,
  content: object | string | null,
): Promise<string> {
  const txId = await update_opinion(explorerUri, profileBox, undefined, content);
  if (!txId) throw new Error('Failed to update profile data.');
  return txId;
}

/**
 * Reputation of a profile_id = total ERG/tokens burned against it.
 * This is the simple stub Josemi asked for — we may layer benchmark-result
 * reputation on top later.
 */
export function getProfileReputation(proof: ReputationProof): number {
  return total_burned(proof);
}

export type { ReputationProof, RPBox, TypeNFT };
