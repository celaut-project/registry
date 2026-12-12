/**
 * Strict Definition (Tag-Prose-Formal) — the concept-formalization half of the
 * Strict-Definition + Dependency-and-Trust-Framework pair. See
 * `trustFramework.ts` for the assessment half they compose into.
 *
 * A Strict Definition is an improvable, brand-free formalization of ANY concept
 * — an objective, a benchmark space, or a *network* — expressed as:
 *
 *   tag     a short machine key, `<kind>:<slug>` (e.g. "network:celaut-comm-domain")
 *   prose   the human-readable definition
 *   formal  a string: the definition that a machine reads; for kind network it is the
 *           JSON text {actions, peer_discovery, protocol}
 *
 * Opinion type: descriptors/opinion_types/strict-definition.descriptor. The registers
 * of the new reputation proof layout:
 *
 *   R4  the blake2b-256 digest of the formal of the strict-definition type
 *   R5  the id `<type>:<digest>` of the UTF-8 bytes of the member formal (ASCII bytes)
 *   R6  (locked, id)
 *   R7  proposition (author ergoTree)
 *   R8  polarization : Bool
 *   R9  the canonical JSON {formal, kind, prose, tag}, or its digest in mode id
 *
 * The identity of a definition is its formal (not a box id). A Dependency-and-Trust-
 * Framework opinion then has R5 = that id. The encoders below give the exact bytes;
 * `src/lib/registry/core.mjs` (buildStrictDefinitionOpinion) is the one writer.
 */

import { canonicalJson, parseNetworkFormal, definitionIdOf } from './registry/core.mjs';
import type { ActionAssessment, FrameworkContent } from './trustFramework';

/**
 * The kind of concept a Strict Definition formalizes. The tag is prefixed with
 * this so consumers can dispatch on `formal`'s shape without guessing.
 */
export enum ConceptKind {
  Objective = 'objective',
  Benchmark = 'benchmark',
  Network = 'network'
}

/**
 * Machine-checkable spec for a *network* Strict Definition. Captures exactly the
 * properties the Sigmaverse KyA assessment (the Trust Framework) needs to reason
 * about — the comm domain, how peers are found, and the fundamental actions that
 * will each be scored on trust + access.
 */
export interface NetworkFormalSpec {
  /** Communication domain / protocol stack, e.g. "grpc/celaut-v1". */
  protocol: string;
  /** How peers discover each other, e.g. "static", "environment_variable", "dht". */
  peerDiscovery: string;
  /**
   * The fundamental network actions that the Trust Framework assesses, as a
   * dict mapping each action's machine name → a human-readable description of
   * what it does. Every key here should appear as an ActionAssessment in the
   * DTF that points at this definition, so the two boxes stay in lockstep.
   */
  actions: Record<string, string>;
}

/** The content (R9) of a Strict Definition. */
export interface StrictDefinitionContent {
  kind: ConceptKind;
  /** `<kind>:<slug>` — must start with `kind`. */
  tag: string;
  prose: string;
  /** The formal: a string. For kind network, the JSON text of `encodeNetworkFormal`. */
  formal: string;
}

/** A Strict Definition whose concept is a network. */
export interface NetworkDefinition extends StrictDefinitionContent {
  kind: ConceptKind.Network;
}

/** The formal text of a network spec: canonical JSON {actions, peer_discovery, protocol}. */
export function encodeNetworkFormal(spec: NetworkFormalSpec): string {
  return new TextDecoder().decode(
    canonicalJson({ actions: spec.actions, peer_discovery: spec.peerDiscovery, protocol: spec.protocol })
  );
}

/** The network spec of a formal text, or null if it is not the network form. */
export function decodeNetworkFormal(formal: string): NetworkFormalSpec | null {
  const v = parseNetworkFormal(formal);
  if (!v) return null;
  return { protocol: v.protocol, peerDiscovery: v.peer_discovery, actions: { ...v.actions } };
}

/** The network spec of a network definition, or null. */
export function networkSpecOf(def: StrictDefinitionContent): NetworkFormalSpec | null {
  return def.kind === ConceptKind.Network ? decodeNetworkFormal(def.formal) : null;
}

/** The id of a definition: the id `<type>:<digest>` of the UTF-8 bytes of its formal. */
export function strictDefinitionId(def: StrictDefinitionContent): string {
  return definitionIdOf(def.formal);
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Build the R9 content for a network Strict Definition. Enforces the invariants
 * the on-chain schema can't (non-empty prose, well-formed tag, at least one
 * assessable action) so a malformed definition never reaches a box.
 *
 * @throws if any field is empty/blank or the slug is not kebab-case.
 */
export function makeNetworkDefinition(
  slug: string,
  prose: string,
  formal: NetworkFormalSpec
): NetworkDefinition {
  if (!SLUG_RE.test(slug)) {
    throw new Error(`makeNetworkDefinition: slug must be kebab-case, got "${slug}"`);
  }
  if (prose.trim().length === 0) {
    throw new Error('makeNetworkDefinition: prose is required');
  }
  if (formal.protocol.trim().length === 0 || formal.peerDiscovery.trim().length === 0) {
    throw new Error('makeNetworkDefinition: protocol and peerDiscovery are required');
  }
  if (Object.keys(formal.actions).length === 0) {
    throw new Error('makeNetworkDefinition: at least one network action is required');
  }
  return {
    kind: ConceptKind.Network,
    tag: `${ConceptKind.Network}:${slug}`,
    prose,
    formal: encodeNetworkFormal(formal)
  };
}

/**
 * Serialize a Strict Definition into the text of its content (R9): canonical JSON
 * {formal, kind, prose, tag}, members sorted, no white space.
 */
export function encodeStrictDefinitionR9(def: StrictDefinitionContent): string {
  if (!def.tag.startsWith(`${def.kind}:`)) {
    throw new Error(`encodeStrictDefinitionR9: tag "${def.tag}" must start with "${def.kind}:"`);
  }
  if (typeof def.formal !== 'string' || def.formal.length === 0) {
    throw new Error('encodeStrictDefinitionR9: formal must be a string that is not empty');
  }
  return new TextDecoder().decode(
    canonicalJson({ formal: def.formal, kind: def.kind, prose: def.prose, tag: def.tag })
  );
}

/** Parse the text of a Strict Definition content back into its structure. */
export function decodeStrictDefinitionR9(rawContent: string): StrictDefinitionContent {
  return JSON.parse(rawContent) as StrictDefinitionContent;
}

/** Type guard: is this Strict Definition about a network (with a formal of the network form)? */
export function isNetworkDefinition(def: StrictDefinitionContent): def is NetworkDefinition {
  return def.kind === ConceptKind.Network && networkSpecOf(def) !== null;
}

/**
 * Bridge a network definition to a Dependency-and-Trust-Framework payload: pair
 * each declared network action with the trust/access levels supplied for it. The
 * result is the FrameworkContent of a DTF opinion, whose R5 is the id of this
 * definition (strictDefinitionId).
 *
 * @throws if `levels` doesn't cover exactly the definition's declared actions.
 */
export function assessNetwork(
  def: NetworkDefinition,
  levels: Record<string, Omit<ActionAssessment, 'name'>>
): FrameworkContent {
  const spec = networkSpecOf(def);
  if (!spec) throw new Error('assessNetwork: the formal of the definition is not the network form');
  const declared = Object.keys(spec.actions);
  const supplied = Object.keys(levels);
  const missing = declared.filter((a) => !(a in levels));
  const extra = supplied.filter((a) => !declared.includes(a));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `assessNetwork: levels must cover exactly the declared actions ` +
        `(missing: [${missing.join(', ')}], extra: [${extra.join(', ')}])`
    );
  }
  return {
    actions: declared.map((name) => ({ name, ...levels[name] }))
  };
}
