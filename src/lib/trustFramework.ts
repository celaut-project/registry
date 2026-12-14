/**
 * Network definition + Dependency-and-Trust-Framework opinion types.
 *
 * Two brand-free opinion types so a user only has to think about the *objective* they
 * want; everything under it (services, benchmarks, and the networks services
 * connect through) is pinned down formally — no logos, no marketing.
 *
 * Both are opinions of the reputation proof layout. Each type is a descriptor
 * (descriptors/opinion_types/network-definition.descriptor and
 * dependency-trust-framework.descriptor):
 *
 *   R4  the blake2b-256 digest of the formal of the opinion type (no Type NFT)
 *   R5  the object bytes that the formal of the type gives
 *   R6  (locked, (object_digest, content_digest))
 *   R7  proposition (author ergoTree)
 *   R8  polarization : Bool
 *   R9  the content (canonical JSON), or its digest in mode id
 *
 *  1. Network definition
 *     ───────────────────
 *     An improvable formalization of a network as a `formal` object + a `name` + human
 *     `prose`. Its id is the id of the canonical bytes of its formal, and R5 is the 32
 *     bytes of its digest.
 *
 *  2. Dependency and Trust Framework
 *     ──────────────────────────────
 *     A Sigmaverse-Quality-Standard KyA assessment OF a network definition.
 *     R5 is the same object (not a box id) and R9 is the per-action trust +
 *     access structure {actions: [{access, name, trust}]}, sorted by name. The set of
 *     names is the set of actions of the formal of the network. See
 *     https://ergoforum.org/t/sigmaverse-update/5222
 *
 * The two summary scores (Weakest Link, Average Risk) are NOT stored on-chain.
 * They are a pure function of the R9 structure and are computed OFF-CHAIN by
 * `computeFrameworkScores` below — anyone can recompute them from the content.
 */

import { canonicalJson } from './registry/core.mjs';

/**
 * Trust Category — how an action's validity is secured.
 * (Sigmaverse Quality Standard; ascending = worse.)
 */
export enum TrustLevel {
  /** Validity is exclusively the immutable smart-contract script. */
  TrustMinimized = 1,
  /** Depends on external crypto-economic actors with incentive-based security. */
  CryptoEconomic = 2,
  /** Requires fiduciary trust in permissioned devs / governance. */
  Fiduciary = 3
}

/**
 * Access Category — user sovereignty over execution.
 * (Sigmaverse Quality Standard; ascending = worse.)
 */
export enum AccessLevel {
  /** Verifiable Artifact — the user runs the software in their own environment. */
  VerifiableArtifact = 1,
  /** Centralized Service Dependency — relies on a third-party hosted service. */
  CentralizedService = 2
}

/** One fundamental action of the assessed system, scored on both axes. */
export interface ActionAssessment {
  /** Human-readable action name, e.g. "create proposal", "claim funds". */
  name?: string;
  trust: TrustLevel;
  access: AccessLevel;
}

/**
 * The R9 payload of a Dependency-and-Trust-Framework box (JSON, utf8).
 * Mirrors the sigma-reputation-system convention where R9 holds the object's content.
 */
export interface FrameworkContent {
  actions: ActionAssessment[];
}

/** The two Sigmaverse summary scores. Derived, never stored on-chain. */
export interface FrameworkScores {
  /** Weakest Link — the single highest (worst) level across every category. 1..3. */
  weakestLink: number;
  /** Average Risk — mean of every assigned level (rounded to 2 decimals). 1..3. */
  averageRisk: number;
}

/**
 * Compute the two Sigmaverse summary scores from a Dependency-and-Trust-Framework's
 * per-action structure. Pure, deterministic, OFF-CHAIN.
 *
 * @throws if `actions` is empty (a framework with no actions is meaningless).
 */
export function computeFrameworkScores(actions: ActionAssessment[]): FrameworkScores {
  if (actions.length === 0) {
    throw new Error('computeFrameworkScores: at least one action is required');
  }

  let maxLevel = 0;
  let totalLevels = 0;
  for (const a of actions) {
    maxLevel = Math.max(maxLevel, a.trust, a.access);
    totalLevels += a.trust + a.access;
  }

  const levelCount = actions.length * 2; // one trust + one access per action
  const averageRisk = Math.round((totalLevels / levelCount) * 100) / 100;

  return { weakestLink: maxLevel, averageRisk };
}

/**
 * Serialize the framework structure into the text of its content (R9): canonical
 * JSON {actions: [{access, name, trust}]}, members sorted, no white space.
 */
export function encodeFrameworkR9(actions: ActionAssessment[]): string {
  const byName = (a: ActionAssessment, b: ActionAssessment) => compareUtf8(a.name ?? '', b.name ?? '');
  return new TextDecoder().decode(
    canonicalJson({ actions: [...actions].sort(byName).map((a) => ({ access: a.access, name: a.name, trust: a.trust })) })
  );
}

/** Order of two texts by their UTF-8 bytes (the order that the formal of the framework gives). */
function compareUtf8(a: string, b: string): number {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  for (let j = 0; j < Math.min(x.length, y.length); j++) if (x[j] !== y[j]) return x[j] - y[j];
  return x.length - y.length;
}

/** Parse a framework box's R9 `raw_content` back into its structure. */
export function decodeFrameworkR9(rawContent: string): FrameworkContent {
  return JSON.parse(rawContent) as FrameworkContent;
}
