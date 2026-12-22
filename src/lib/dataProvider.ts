/**
 * DataProvider interface for Celaut Registry.
 * Both the real Ergo API and the in-memory mock DB implement this interface,
 * allowing seamless swapping between demo and live modes.
 */

import type {
  Objective,
  Coverage,
  Benchmark,
  Result,
  ObjectiveCreationInput,
  CoverageCreationInput,
  BenchmarkCreationInput,
  ResultCreationInput,
  ServiceInfoCreationInput,
  NetworkDefinitionCreationInput,
  TrustFrameworkCreationInput,
  DescriptorClaim,
  DescriptorClaimCreationInput,
  ObjectiveArtifact,
  ObjectiveArtifactCreationInput,
  PageComment
} from './types';

export interface DataProvider {
  /** Load all objectives (lightweight — heavy relations hydrated lazily). */
  loadObjectives(): Promise<Objective[]>;

  /**
   * Hydrate a single objective's heavy relations (coverages, benchmarks,
   * per-benchmark results). Idempotent and on-demand.
   */
  hydrateObjective(objective: Objective): Promise<void>;

  /** Load coverages for a given objective box ID. */
  loadCoverages(objectiveId: string): Promise<Coverage[]>;

  /** Load coverages that target a given benchmark ID. */
  loadBenchmarkCoverages(benchmarkId: string): Promise<Coverage[]>;

  /** Load benchmarks for a given objective box ID. */
  loadBenchmarks(objectiveId: string): Promise<Benchmark[]>;

  /** Load results for a given benchmark ID. */
  loadResults(benchmarkId: string): Promise<Result[]>;

  /** Create a new objective profile. */
  createObjective(input: ObjectiveCreationInput): Promise<string>;

  /** Create a new coverage opinion. */
  createCoverage(input: CoverageCreationInput): Promise<string>;

  /** Create a new benchmark opinion. */
  createBenchmark(input: BenchmarkCreationInput): Promise<string>;

  /** Create a new result opinion. */
  createResult(input: ResultCreationInput): Promise<string>;

  /** Publish a Service Data opinion (functional spec fragment for a service). */
  createServiceData(input: ServiceInfoCreationInput): Promise<string>;

  /** Publish a Service Metadata opinion (descriptive info for a service). */
  createServiceMetadata(input: ServiceInfoCreationInput): Promise<string>;

  /** Publish a network definition (formal, name, prose) box on-chain. */
  createNetworkDefinition(input: NetworkDefinitionCreationInput): Promise<string>;

  /** Publish a Dependency Trust Framework box pointing at a network definition. */
  createTrustFramework(input: TrustFrameworkCreationInput): Promise<string>;

  /** Load the claims about descriptors: all, or those that name a formal id. */
  loadDescriptorClaims(formalId?: string): Promise<DescriptorClaim[]>;

  /** Publish an opinion for or against a claim of synonym or of subset. */
  createDescriptorClaim(input: DescriptorClaimCreationInput): Promise<string>;

  /** The images of an objective, with the reputation of each opinion. */
  loadObjectiveArtifacts(objectiveId: string): Promise<ObjectiveArtifact[]>;

  /** Publish an opinion for or against an image of an objective. */
  createObjectiveArtifact(input: ObjectiveArtifactCreationInput): Promise<string>;

  /** The bytes of an image file by its id, or null if no source gives them. */
  loadArtifactBytes(fileId: string): Promise<Uint8Array | null>;

  /** The forum comments about a thing (by its id), with the reputation of each author. */
  loadPageComments(thingId: string): Promise<PageComment[]>;
}
