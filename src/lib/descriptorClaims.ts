/** From the input of the claim form to the opinion plan of the core. */
import { buildSynonymOpinion, buildSubsetOpinion } from './registry/core.mjs';
import type { ClaimDerivation, DescriptorClaimCreationInput } from './types';

/** The plan of an opinion about a claim. Throws if the claim breaks a rule of its type. */
export function claimPlanOf(input: DescriptorClaimCreationInput, { locked = false } = {}) {
  const opts = { positive: input.positive, locked };
  return input.type === 'descriptor-synonym'
    ? buildSynonymOpinion({ ids: [input.firstId, input.secondId], derivation: input.derivation }, opts)
    : buildSubsetOpinion({ subsetId: input.firstId, wholeId: input.secondId }, opts);
}

/** The pairs of a text with one line `<old id>=<new id>` for each pair. Blank lines do not count. */
export function parsePairLines(text: string): ClaimDerivation['pairs'] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split('=');
      if (parts.length !== 2) throw new Error(`Write each replacement as <old id>=<new id> (got ${line})`);
      return { old: parts[0].trim(), new: parts[1].trim() };
    });
}
