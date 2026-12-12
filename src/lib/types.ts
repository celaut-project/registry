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
/** How R9 holds the content: the content itself, or its blake2b-256 digest (R6.id). */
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
   * Block height at which the objective box was created. Used to canonically order
   * an objective pair (newer vs older) when building a relationship topic id, so the
   * same pair always resolves to the same `{newer_objective}_{older_objective}` topic
   * regardless of which side you open the discussion from.
   */
  creationHeight?: number;
  /**
   * Internal flag set once the provider has hydrated this objective's heavy
   * relations (coverages, benchmarks, per-benchmark results). Used to make
   * lazy hydration idempotent — see ErgoDataProvider.hydrateObjective.
   */
  __hydrated?: boolean;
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

/** One case axis of a benchmark: a name and a description. Not a celaut.Descriptor. */
export interface CaseDescriptor {
  name: string;
  description: string;
}

export interface PerformanceMetric {
  name: string;
  description: string;
  higherIsBetter: boolean;
}

export interface CaseExecutionData {
  /** Numerical values corresponding positionally to the Benchmark's caseDescriptors */
  caseMeta: number[];
  /** Numerical measurements corresponding positionally to the Benchmark's performanceMetrics */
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
 * R5 is the ASCII bytes of the service id `<type>:<digest>`.
 *
 * The mode is R6.id (no heuristic on the R9 bytes):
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

import type { StrictDefinitionContent } from './strictDefinition';
import type { ActionAssessment } from './trustFramework';

/** A Strict Definition (Tag-Prose-Formal). Its id is the id of its formal (R5). */
export interface StrictDefinitionBox {
  /** The definition id: the id of the UTF-8 bytes of content.formal. */
  id: string;
  boxId: string;
  profileId: string;
  content: StrictDefinitionContent;
  reputation?: number;
}

/** A Dependency Trust Framework opinion. */
export interface TrustFrameworkBox {
  boxId: string;
  profileId: string;
  /** R5: the id of the network Strict Definition this framework assesses. */
  definitionId: string;
  actions: ActionAssessment[];
  reputation?: number;
}

/** Input for publishing a Strict Definition: {kind, tag, prose, formal (a string)}. */
export interface StrictDefinitionCreationInput {
  content: StrictDefinitionContent;
  tokenAmount?: number;
  mainBox?: unknown;
}

/** Input for publishing a Dependency Trust Framework box on-chain. */
export interface TrustFrameworkCreationInput {
  /** R5: the id of the network Strict Definition this framework assesses. */
  definitionId: string;
  /** The formal of the definition, to check that the names are its actions. */
  networkFormal?: string;
  content: { actions: ActionAssessment[] };
  tokenAmount?: number;
  mainBox?: unknown;
}

/** Payload used to create a Service Data / Service Metadata opinion. */
export interface ServiceInfoCreationInput {
  /** Service id `<type>:<digest>` the info is about — its ASCII bytes are R5. */
  serviceId: string;
  /**
   * service-metadata: {name, description, tags}. service-data: `{ contentHex }`, the
   * bytes of a serialized celaut.Service fragment. The mode (inline or id) is selected
   * by the size of the box.
   */
  content: Record<string, unknown>;
  /** Reputation token amount to allocate to the opinion. */
  tokenAmount?: number;
  /** Optional main box used for live on-chain writes. */
  mainBox?: unknown;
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
