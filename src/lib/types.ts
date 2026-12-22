/**
 * Core domain types for Celaut Registry — decentralized AI problem registry on Ergo.
 *
 * Hierarchy:
 *   Objective → Benchmark (defines HOW to measure) → Result (actual measurement)
 *          → Coverage (which services claim to solve this objective)
 *
 * Note (per Josemi 2026-06-10):
 *  - Entities do NOT carry an `author` property. The author of every element
 *    is its `profile_id` — the token_id of the reputation proof that signed it,
 *    derivable from the on-chain box. UI should resolve it via the reputation
 *    library when display is needed.
 *  - Entities do NOT carry an inline `discussion` array. Comments are rendered
 *    by the `<Forum topic_id={...}>` component using the entity's own id.
 */

/**
 * An Objective represents a registered AI problem on-chain.
 *
 * Opinion type: descriptors/opinion_types/objective.descriptor. Its id is the id
 * `<type>:<digest>` of the UTF-8 bytes of its formal (R5 of its opinions). Many
 * publishers can publish on one objective; the reader groups them by id.
 */
/** How R9 holds the content: the content itself, or its blake2b-256 digest (R6.content_digest). */
export type OpinionMode = 'inline' | 'id';

/** One opinion box (a box pointer, not an identity) that gives weight to an entity. */
export interface OpinionRef {
  boxId: string;
  profileId: string;
  amount: number;
  positive: boolean;
  locked: boolean;
  mode: OpinionMode;
}

export interface Objective {
  /** The objective id: the id of its formal. */
  id: string;
  /** The box of the opinion whose name and prose are shown (a pointer only). */
  boxId: string;
  profileId: string;
  name: string;
  prose: string;
  formal: string;
  tags: string[];
  domain: string;
  /** Objective ids that this objective extends. */
  extends: string[];
  coverages: Coverage[];
  benchmarks: Benchmark[];
  resultCount: number;
  reputation?: number;
  /** Net weight of the opinions on this objective (amount; negative opinions subtract). */
  weight?: number;
  opinions?: OpinionRef[];
  mode?: OpinionMode;
  /** Id `<type>:<digest>` of an off-chain source file (content.source). */
  sourceHash?: string;
  /**
   * Block height at which the objective box was created. For display only: the topic of
   * a relation between two objectives does not use it (see forumTopic.ts).
   */
  creationHeight?: number;
  /**
   * Internal flag set once the provider has hydrated this objective's heavy
   * relations (coverages, benchmarks, per-benchmark results). Used to make
   * lazy hydration idempotent — see ErgoDataProvider.hydrateObjective.
   */
  __hydrated?: boolean;
}

/**
 * An offer to publish a file-source (source-application) for a content in mode id. The registry
 * has no hosting of its own: the publisher puts the bytes at `link` and gives the link. A reader
 * gets the bytes from the link and accepts them only if their digest is R9. `proof` is the
 * reputation proof of the publisher (source-application publishes the file-source with it).
 */
export interface ContentSourceOffer {
  link: string;
  /** True if the link gives a text with one URI on each line (the bytes are the bytes of each URI). */
  manifest?: boolean;
  proof: unknown;
}

/** Payload used to create a new Objective. */
export interface ObjectiveCreationInput {
  name: string;
  prose: string;
  formal: string;
  tags: string[];
  domain: string;
  /** Objective ids that this objective extends. */
  extends: string[];
  /** Id `<type>:<digest>` of an off-chain source file (content.source). */
  sourceHash?: string;
  /** Reputation token supply to mint when creating the objective profile. */
  tokenAmount?: number;
  mainBox?: unknown;
  /** For a content in mode id: publish a file-source of the content with this link. */
  contentSource?: ContentSourceOffer;
}

/**
 * A Coverage links a service to an Objective it solves (opinion type
 * objective-coverage), or, with `benchmarkId`, to a Benchmark it runs (opinion type
 * benchmark-runner). One per service: the opinions are grouped by service and weighed.
 */
export interface Coverage {
  boxId: string;
  profileId: string;
  serviceId?: string;
  /**
   * When set, this coverage targets a Benchmark instead of the objective directly —
   * a suggestion that the named service tests the objective following that
   * benchmark's specification. Absent for plain objective-level coverages.
   */
  benchmarkId?: string;
  /** Id of the extended objective that owns this coverage, when it was inherited. */
  inheritedFrom?: string;
  /** True for a service found through a result (not a coverage opinion). */
  indirect?: boolean;
  weight?: number;
  opinions?: OpinionRef[];
  reputation?: number;
}

/** Payload used to create a new Coverage opinion. */
export interface CoverageCreationInput {
  objectiveId: string;
  /**
   * Target benchmark id. When provided, the opinion is a benchmark-runner opinion
   * about the benchmark (R5 = benchmarkId) instead of an objective-coverage opinion.
   */
  benchmarkId?: string;
  serviceId?: string;
  /** Reputation token amount to allocate to the opinion. */
  tokenAmount?: number;
  /** Optional main box used for live on-chain writes. */
  mainBox?: unknown;
}

/**
 * One case axis of a benchmark: a name, a description and a unit. The value of this axis
 * in a case of a result is an integer number of the unit (for example `byte`). Not a celaut.Descriptor.
 */
export interface CaseDescriptor {
  name: string;
  description: string;
  /** The unit of the integer values of this axis (for example `byte`). Required to publish. */
  unit: string;
}

export interface PerformanceMetric {
  name: string;
  description: string;
  /** The unit of the integer values of this metric (for example `microsecond`). Required to publish. */
  unit: string;
  higherIsBetter: boolean;
}

export interface CaseExecutionData {
  /** Integer values, in the unit of each item, corresponding positionally to the Benchmark's caseDescriptors */
  caseMeta: number[];
  /** Integer measurements, in the unit of each item, corresponding positionally to the Benchmark's performanceMetrics */
  metricsValues: number[];
}

/**
 * A Benchmark defines the structure/criteria for how results
 * are evaluated for a given objective — metrics, units, pass thresholds.
 */
/* Opinion type: descriptors/opinion_types/objective-benchmark.descriptor (R5 = the objective id). */
export interface Benchmark {
  /** The benchmark id: the id of its content. */
  id: string;
  boxId?: string;
  profileId: string;
  objectiveId: string;
  name: string;
  description: string;
  caseDescriptors: CaseDescriptor[];
  performanceMetrics: PerformanceMetric[];
  results: Result[];
  /**
   * Coverages that target this benchmark — services suggested to test the
   * objective following this benchmark's spec. Loaded lazily; defaults to [].
   */
  coverages?: Coverage[];
  /** Id of the extended objective that owns this benchmark, when it was inherited. */
  inheritedFrom?: string;
  reputation?: number;
  weight?: number;
  opinions?: OpinionRef[];
  mode?: OpinionMode;
  /** Id `<type>:<digest>` of an off-chain source file (content.source). */
  sourceHash?: string;
}

/** Payload used to create a new Benchmark opinion. */
export interface BenchmarkCreationInput {
  objectiveId: string;
  name: string;
  description: string;
  caseDescriptors: CaseDescriptor[];
  performanceMetrics: PerformanceMetric[];
  /** Id `<type>:<digest>` of an off-chain source file (content.source). */
  sourceHash?: string;
  /** Reputation token amount to allocate to the opinion. */
  tokenAmount?: number;
  mainBox?: unknown;
  /** For a content in mode id: publish a file-source of the content with this link. */
  contentSource?: ContentSourceOffer;
}

/**
 * A Result is an individual benchmark result submitted on-chain,
 * evaluating a service's performance against an Objective's Benchmark.
 */
/* Opinion type: descriptors/opinion_types/benchmark-result.descriptor (R5 = the benchmark id). */
export interface Result {
  /** The result id: the id of its content. */
  id: string;
  boxId?: string;
  profileId: string;
  benchmarkId: string;
  serviceId: string;
  data: CaseExecutionData[];
  notes: string;
  timestamp: number;
  reputation?: number;
  weight?: number;
  opinions?: OpinionRef[];
  mode?: OpinionMode;
  /** Id `<type>:<digest>` of an off-chain source file (content.source). */
  sourceHash?: string;
}

/** Payload used to create a new Result opinion. */
export interface ResultCreationInput {
  benchmarkId: string;
  serviceId: string;
  data: CaseExecutionData[];
  notes: string;
  timestamp?: number;
  /** Id `<type>:<digest>` of an off-chain source file (content.source). */
  sourceHash?: string;
  /** Reputation token amount to allocate to the opinion. */
  tokenAmount?: number;
  /** Optional main box used for live on-chain writes. */
  mainBox?: unknown;
  /** The result is always in mode id: publish a file-source of the content with this link. */
  contentSource?: ContentSourceOffer;
}

/**
 * Service info (metadata + data) — on-chain fragments of a service's celaut
 * specification, keyed by service id (R5), so the UI can show basic info without
 * downloading the full service.
 *
 * Opinion types (descriptors/opinion_types/):
 *  - service-data     → a serialized celaut.Service fragment (protobuf): schema, and
 *                       optionally api, network, container architecture/init/resources/devices.
 *  - service-metadata → {name, description, tags}, for a person.
 * R5 is Hash.type then Hash.value of the service id `<type>:<digest>` (bytes).
 *
 * The mode is R6.content_digest (no heuristic on the R9 bytes):
 *  - `inline` — R9 is the content.
 *  - `id`     — R9 is the blake2b-256 digest of the content; the content is got by
 *    that digest (source-application FILE_SOURCE) and accepted only if it matches.
 */
export type ServiceInfoMode = OpinionMode;

/** One API slot of a service (a port + its transport/protocol stack). */
export interface ServiceApiSlot {
  port?: number;
  transport?: string[];
  protocol?: string[];
  [key: string]: unknown;
}

/**
 * service-data — a serialized celaut.Service fragment. The registry has no protobuf
 * reader yet: live data keeps the bytes in `contentHex`, and the decoded fields below
 * are only filled by demo data.
 */
export interface ServiceData {
  boxId: string;
  profileId: string;
  serviceId: string;
  mode: ServiceInfoMode;
  /** blake2b-256 of the content (R9 in mode id). */
  contentDigest?: string;
  /** The content bytes in base 16, when known. */
  contentHex?: string;
  /** Decoded fields (demo data only until a protobuf reader exists). */
  content?: Record<string, unknown>;
  /** celaut `container` block (architecture, filesystem, entrypoint, …). */
  container?: Record<string, unknown>;
  /** celaut `api` — port/transport/protocol slots (shape as-published). */
  api?: ServiceApiSlot[] | unknown;
  /** celaut `network` — network requirements/tags (shape as-published). */
  network?: unknown;
  /** Convenience: architecture string derived from `container`. */
  architecture?: string;
  reputation?: number;
}

/** service-metadata — {name, description, tags} about a service, for a person. */
export interface ServiceMetadata {
  boxId: string;
  profileId: string;
  serviceId: string;
  mode: ServiceInfoMode;
  /** blake2b-256 of the content (R9 in mode id). */
  contentDigest?: string;
  /** The content; undefined in mode id until it is resolved. */
  content?: Record<string, unknown>;
  name?: string;
  description?: string;
  tags?: string[];
  reputation?: number;
}

import type { NetworkDefinitionContent, NetworkFormalObject } from './networkDefinition';
import type { ActionAssessment } from './trustFramework';

/** A network definition. Its id is the id of the canonical bytes of its formal (R5 is its digest). */
export interface NetworkDefinitionBox {
  /** The network id: the id of the canonical bytes of content.formal. */
  id: string;
  boxId: string;
  profileId: string;
  content: NetworkDefinitionContent;
  reputation?: number;
}

/** A Dependency Trust Framework opinion. */
export interface TrustFrameworkBox {
  boxId: string;
  profileId: string;
  /** R5: the id of the network definition this framework assesses. */
  networkId: string;
  actions: ActionAssessment[];
  reputation?: number;
}

/** Input for publishing a network definition: {name, prose, formal}. */
export interface NetworkDefinitionCreationInput {
  content: NetworkDefinitionContent;
  tokenAmount?: number;
  mainBox?: unknown;
  contentSource?: ContentSourceOffer;
}

export type ArtifactRole = 'cover' | 'logo' | 'gallery';

/** An image of an objective, with the positive and the negative opinions about it. */
export interface ObjectiveArtifact {
  /** The id of the content of the opinion. */
  id: string;
  objectiveId: string;
  title: string;
  description: string;
  role: ArtifactRole;
  mediaType: string;
  /** The blake2b-256 id of the image file. */
  fileId: string;
  positiveAmount: number;
  negativeAmount: number;
  opinions: Array<{ boxId: string; profileId: string; amount: number; positive: boolean; reputation?: number }>;
}

/** Input for publishing an opinion about an image of an objective. */
export interface ObjectiveArtifactCreationInput {
  objectiveId: string;
  title: string;
  description: string;
  role: ArtifactRole;
  mediaType: string;
  fileId: string;
  positive: boolean;
  /** The bytes of the image. Demo mode keeps them; the chain does not. */
  bytes?: Uint8Array;
  tokenAmount?: number;
  mainBox?: unknown;
}

/** A comment of the forum as a landing page shows it. */
export interface PageComment {
  id: string;
  /** The proof token of the author. */
  profileId: string;
  /** Plain text. */
  text: string;
  /** For or against the thing that the comment is about. */
  positive: boolean;
  /** The ERG (nanoERG) that the profile of the author holds. */
  reputation: number;
  timestamp: number;
  isSpam: boolean;
}

export type ClaimType = 'descriptor-synonym' | 'descriptor-subset';

export interface ClaimDerivation {
  from: string;
  pairs: Array<{ old: string; new: string }>;
}

/** A claim about two formals, with the positive and the negative opinions about it. */
export interface DescriptorClaim {
  type: ClaimType;
  /** For a subset, the id of the subset. */
  firstId: string;
  /** For a subset, the id of the whole. */
  secondId: string;
  weight: number;
  positiveAmount: number;
  negativeAmount: number;
  opinions: Array<{
    boxId: string;
    profileId: string;
    amount: number;
    positive: boolean;
    derivation?: ClaimDerivation;
  }>;
}

/** Input for publishing an opinion about a claim of synonym or of subset. */
export interface DescriptorClaimCreationInput {
  type: ClaimType;
  firstId: string;
  secondId: string;
  positive: boolean;
  /** Only for a synonym. */
  derivation?: ClaimDerivation;
  tokenAmount?: number;
  mainBox?: unknown;
}

/** Input for publishing a Dependency Trust Framework box on-chain. */
export interface TrustFrameworkCreationInput {
  /** R5: the id of the network definition this framework assesses. */
  networkId: string;
  /** The formal of the network, to check that the names are its actions. */
  networkFormal?: NetworkFormalObject;
  content: { actions: ActionAssessment[] };
  tokenAmount?: number;
  mainBox?: unknown;
  contentSource?: ContentSourceOffer;
}

/** Payload used to create a Service Data / Service Metadata opinion. */
export interface ServiceInfoCreationInput {
  /** Service id `<type>:<digest>` the info is about — its bytes Hash.type then Hash.value are R5. */
  serviceId: string;
  /**
   * service-metadata: {name, description, tags}. service-data: `{ contentHex }`, the
   * bytes of a serialized celaut.Service fragment. The mode (inline or id) is selected
   * by the size of the content: more than 2048 bytes goes in mode id.
   */
  content: Record<string, unknown>;
  /** Reputation token amount to allocate to the opinion. */
  tokenAmount?: number;
  /** Optional main box used for live on-chain writes. */
  mainBox?: unknown;
  /** For a content in mode id: publish a file-source of the content with this link. */
  contentSource?: ContentSourceOffer;
}

/** Result from creating an entity. */
export interface EntityWriteResult {
  txId: string;
}

/** Tab options for the main navigation. */
export type ActiveTab = 'gallery' | 'submit' | 'profile';

/** Error types for API operations. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode?: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export class NetworkError extends ApiError {
  constructor(message: string) {
    super(message, 'NETWORK_ERROR');
    this.name = 'NetworkError';
  }
}

export class ParseError extends ApiError {
  constructor(message: string) {
    super(message, 'PARSE_ERROR');
    this.name = 'ParseError';
  }
}
