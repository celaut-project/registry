/**
 * Network definition — the formalization half of the network-definition +
 * dependency-trust-framework pair. See `trustFramework.ts` for the assessment half
 * they compose into.
 *
 * A network definition is an improvable, brand-free formalization of a *network*:
 *
 *   formal  the machine-readable definition: the actions that a peer can do, how peers
 *           find each other, and the protocol (a JSON object)
 *   name    a short name for a person
 *   prose   the text for a person (CommonMark)
 *
 * Opinion type: descriptors/opinion_types/network-definition.descriptor. The registers of
 * the reputation proof layout:
 *
 *   R4  the blake2b-256 digest of the formal of the network-definition type
 *   R5  the 32 bytes of the digest of the canonical bytes (RFC 8785) of the formal
 *   R6  (locked, (object_digest, content_digest))
 *   R7  proposition (author ergoTree)
 *   R8  polarization : Bool
 *   R9  the canonical JSON {formal, name, prose}, or its digest in mode id
 *
 * The identity of a network is its formal (not a box id, not its name): two publishers
 * that give the same formal give opinions about one network. A dependency-trust-framework
 * opinion then has the same object. `src/lib/registry/core.mjs`
 * (buildNetworkDefinitionOpinion) is the one writer of the content.
 */

import { canonicalJson, idOfBytes, parseNetworkFormal } from './registry/core.mjs';
import type { ActionAssessment, FrameworkContent } from './trustFramework';

/**
 * Machine-checkable spec of a *network*. Captures exactly the properties the Sigmaverse
 * KyA assessment (the trust framework) needs to reason about — the protocol, how peers
 * are found, and the fundamental actions that will each be scored on trust + access.
 */
export interface NetworkFormalSpec {
  /** The protocol that the peers use, e.g. "grpc/celaut-v1". */
  protocol: string;
  /** How peers find each other, e.g. "static", "environment_variable", "dht". */
  peerDiscovery: string;
  /**
   * The fundamental network actions that the trust framework assesses, as a dict mapping
   * each action's machine name → a human-readable description of what it does. Every key
   * here should appear as an ActionAssessment in the framework that points at this
   * network, so the two stay in lockstep.
   */
  actions: Record<string, string>;
}

/** The content of a network definition: the formal, a name and the prose. */
export interface NetworkDefinitionContent {
  /** A short name for a person. */
  name: string;
  prose: string;
  formal: NetworkFormalSpec;
}

/** The formal object of the content (members actions, peer_discovery and protocol), as core gives it. */
export interface NetworkFormalObject {
  actions: Record<string, string>;
  peer_discovery: string;
  protocol: string;
}

/** The action names in the order of their code units, as the canonical form of RFC 8785 writes them. */
const sortedActions = (actions: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(actions).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** The formal object of a spec (the form that goes in the content). */
export function networkFormalOf(spec: NetworkFormalSpec): NetworkFormalObject {
  return { actions: sortedActions(spec.actions), peer_discovery: spec.peerDiscovery, protocol: spec.protocol };
}

/** The spec of a formal object, or null if it is not the form of a network formal. */
export function networkSpecFromFormal(formal: unknown): NetworkFormalSpec | null {
  const v = parseNetworkFormal(formal);
  if (!v) return null;
  return { protocol: v.protocol, peerDiscovery: v.peer_discovery, actions: sortedActions({ ...v.actions }) };
}

/** The network spec of a network definition, or null. */
export function networkSpecOf(def: NetworkDefinitionContent): NetworkFormalSpec | null {
  return def?.formal ? networkSpecFromFormal(networkFormalOf(def.formal)) : null;
}

/** The id of a network: the id `<type>:<digest>` of the canonical bytes of its formal. */
export function networkDefinitionId(def: NetworkDefinitionContent): string {
  return idOfBytes(canonicalJson(networkFormalOf(def.formal)));
}

/**
 * Build the content for a network definition. Enforces the invariants the on-chain
 * schema can't (non-empty name and prose, at least one assessable action) so a malformed
 * definition never reaches a box.
 *
 * @throws if a field is empty or blank.
 */
export function makeNetworkDefinition(name: string, prose: string, formal: NetworkFormalSpec): NetworkDefinitionContent {
  if (name.trim().length === 0) {
    throw new Error('makeNetworkDefinition: name is required');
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
  return { name, prose, formal: { ...formal, actions: sortedActions(formal.actions) } };
}

/** Type guard: has this definition a formal of the network form? */
export function isNetworkDefinition(def: NetworkDefinitionContent): boolean {
  return networkSpecOf(def) !== null;
}

/**
 * Bridge a network definition to a dependency-trust-framework payload: pair each declared
 * network action with the trust/access levels supplied for it. The result is the
 * FrameworkContent of a framework opinion, whose object is the id of this definition
 * (networkDefinitionId).
 *
 * @throws if `levels` doesn't cover exactly the definition's declared actions.
 */
export function assessNetwork(
  def: NetworkDefinitionContent,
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
