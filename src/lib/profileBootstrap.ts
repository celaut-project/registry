/**
 * Profile bootstrap + simple reputation helpers (per Josemi 2026-06-10).
 *
 *  - When the wallet first connects, check whether the user already has a
 *    reputation profile via `fetchAllUserProofs`. If none, prompt them to
 *    create one (a reserve box of the new contract, see createReserve; an optional ERG sacrifice can be added
 *    to boost the profile's reputation right away).
 *  - Reputation surface is intentionally simple in this iteration: it is the
 *    total amount sacrificed against the profile_id (the token_id of the
 *    reputation proof that signed the entity). We expose that via
 *    `getProfileReputation(proof)` which delegates to `total_burned` from the
 *    sigma-reputation-system library.
 *
 * Author of each entity is its `profile_id` — derivable from the on-chain
 * box's token, so we do not carry it inline anymore.
 */

import {
  PROOF_DESCRIPTION_TYPE_ID,
  create_proof,
  fetchAllUserProofs,
  sacrifice_assets,
  total_burned,
  update_opinion,
  type ReputationProof,
  type RPBox,
  type OpinionType,
} from 'sigma-reputation-system';

/**
 * The R4 of a reserve box that the registry creates. The contract needs an R4 on every box,
 * also on the reserve box (R5 = the proof token id). It is the id of the type
 * proof-description of sigma-reputation-system (`PROOF_DESCRIPTION_TYPE_ID`): the digest of its formal.
 */
export const RESERVE_R4_HEX: string = PROOF_DESCRIPTION_TYPE_ID;

/**
 * Returns the user's existing profiles, if any. Pass the current explorer URI.
 *
 * The map of known opinion types is empty here, so the proofs come without the names of
 * their types.
 */
export async function getUserProfiles(
  explorerUri: string,
  types?: string[],
): Promise<ReputationProof[]> {
  return fetchAllUserProofs(explorerUri, null, types, new Map<string, OpinionType>());
}

/** Mint a new proof: one reserve box, R4 = `RESERVE_R4_HEX`, R5 = the new token id. */
async function createReserve(
  explorerUri: string,
  options: {
    totalSupply?: number;
    sacrificeErg?: bigint;
    content?: object | string | null;
  }
): Promise<string> {
  const txId = await create_proof(
    explorerUri,
    options.totalSupply ?? 1,
    RESERVE_R4_HEX,
    options.content ?? null,
    options.sacrificeErg ?? 0n
  );
  if (!txId) throw new Error('Failed to create the reputation proof.');
  return txId;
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
  return { status: 'created', txId: await createReserve(explorerUri, options) };
}

/**
 * Sacrifice additional ERG against an existing profile box, increasing the
 * profile's reputation (= total burned against that profile_id).
 *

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
  return createReserve(explorerUri, options);
}

/**
 * Rewrite the profile's self-defining R9 content (the "Profile Data" fields).
 *
 * The R4 of the proof box is the type proof-description of the library
 * (`PROOF_DESCRIPTION_TYPE_ID`). The proof box is the self-pointing box; `update_opinion` recreates it with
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

export type { ReputationProof, RPBox, OpinionType };
