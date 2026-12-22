/**
 * Data access facade for Celaut Registry.
 * Routes calls to mock DB or real Ergo API based on demo mode setting.
 */

import { get } from 'svelte/store';
import { demoMode } from './config';
import { mockDb } from './mockDb';
import { ergoProvider } from './ergoProvider';
import type { DataProvider } from './dataProvider';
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

/** Get the currently active data provider based on demo mode. */
function getProvider(): DataProvider {
  return get(demoMode) ? mockDb : ergoProvider;
}

/** Load all objectives from the active provider. */
export async function loadObjectives(): Promise<Objective[]> {
  return getProvider().loadObjectives();
}

/** Hydrate a single objective's heavy relations on demand (idempotent). */
export async function hydrateObjective(objective: Objective): Promise<void> {
  return getProvider().hydrateObjective(objective);
}

/** Load coverages for a given objective box ID. */
export async function loadCoverages(objectiveId: string): Promise<Coverage[]> {
  return getProvider().loadCoverages(objectiveId);
}

/** Load coverages that target a given benchmark ID. */
export async function loadBenchmarkCoverages(benchmarkId: string): Promise<Coverage[]> {
  return getProvider().loadBenchmarkCoverages(benchmarkId);
}

/** Load benchmarks for a given objective box ID. */
export async function loadBenchmarks(objectiveId: string): Promise<Benchmark[]> {
  return getProvider().loadBenchmarks(objectiveId);
}

/** Load results for a given benchmark ID. */
export async function loadResults(benchmarkId: string): Promise<Result[]> {
  return getProvider().loadResults(benchmarkId);
}

/** Create a new objective profile. */
export async function createObjective(input: ObjectiveCreationInput): Promise<string> {
  return getProvider().createObjective(input);
}

/** Create a new coverage opinion. */
export async function createCoverage(input: CoverageCreationInput): Promise<string> {
  return getProvider().createCoverage(input);
}

/** Create a new benchmark opinion. */
export async function createBenchmark(input: BenchmarkCreationInput): Promise<string> {
  return getProvider().createBenchmark(input);
}

/** Create a new result opinion. */
export async function createResult(input: ResultCreationInput): Promise<string> {
  return getProvider().createResult(input);
}

export async function createServiceData(input: ServiceInfoCreationInput): Promise<string> {
  return getProvider().createServiceData(input);
}

export async function createServiceMetadata(input: ServiceInfoCreationInput): Promise<string> {
  return getProvider().createServiceMetadata(input);
}

export async function createNetworkDefinition(input: NetworkDefinitionCreationInput): Promise<string> {
  return getProvider().createNetworkDefinition(input);
}

export async function createTrustFramework(input: TrustFrameworkCreationInput): Promise<string> {
  return getProvider().createTrustFramework(input);
}

export async function loadDescriptorClaims(formalId?: string): Promise<DescriptorClaim[]> {
  return getProvider().loadDescriptorClaims(formalId);
}

export async function createDescriptorClaim(input: DescriptorClaimCreationInput): Promise<string> {
  return getProvider().createDescriptorClaim(input);
}

export async function loadObjectiveArtifacts(objectiveId: string): Promise<ObjectiveArtifact[]> {
  return getProvider().loadObjectiveArtifacts(objectiveId);
}

export async function createObjectiveArtifact(input: ObjectiveArtifactCreationInput): Promise<string> {
  return getProvider().createObjectiveArtifact(input);
}

export async function loadArtifactBytes(fileId: string): Promise<Uint8Array | null> {
  return getProvider().loadArtifactBytes(fileId);
}

export async function loadPageComments(thingId: string): Promise<PageComment[]> {
  return getProvider().loadPageComments(thingId);
}
