/**
 * Real Ergo Explorer API data provider.
 * Wraps the existing API functions into the DataProvider interface.
 */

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
  StrictDefinitionCreationInput,
  TrustFrameworkCreationInput
} from './types';
import { loadObjectives as apiLoadObjectives, loadCoverages as apiLoadCoverages, loadBenchmarkCoverages as apiLoadBenchmarkCoverages, loadBenchmarks as apiLoadBenchmarks, loadResults as apiLoadResults } from './api';
import { ApiError } from './types';
import { create_profile, create_opinion } from 'reputation-system';
import type { RPBox } from 'source-application';
import {
  buildObjectiveOpinion,
  buildCoverageOpinion,
  buildBenchmarkOpinion,
  buildResultOpinion
} from './registry/core.mjs';
import {
  SERVICE_DATA_TYPE_ID,
  SERVICE_METADATA_TYPE_ID,
  STRICT_DEFINITION_TYPE_ID,
  DEPENDENCY_TRUST_FRAMEWORK_TYPE_ID
} from './api';

const LOCKED: boolean = true; // For now, we lock the boxes we create. This can be changed later if needed. Esto evita que los boxes puedan actualizarse, pues cada entidad puede ser referenciada por otra, y una actualización de una entidad modificaría su propio identificador (id de la caja), ademas de que no queremos que las entidades puedan ser modificadas una vez creadas, para mantener la integridad de la reputación.

function getMainBox(inputMainBox: unknown, entityName: string): RPBox {
  if (!inputMainBox) {
    throw new ApiError(
      `A main reputation box is required to create ${entityName} on-chain.`,
      'MISSING_MAIN_BOX'
    );
  }

  return inputMainBox as RPBox;
}

class ErgoDataProvider implements DataProvider {
  async loadObjectives(): Promise<Objective[]> {
    // LIGHTWEIGHT initial load. `apiLoadObjectives()` returns objective boxes with
    // their names/tags/domain/prose/profileId/boxId already populated (and
    // EMPTY coverages/benchmarks). That is everything the gallery, search and
    // cards need to render — so we no longer eagerly fan out to the explorer
    // to hydrate every objective's coverages/benchmarks/results up front. Instead
    // each objective is hydrated on demand via `hydrateObjective()` when the user
    // actually searches for or opens it.
    //
    // NOTE: applyObjectiveInheritance is intentionally SKIPPED here. It merges
    // inherited coverages/benchmarks from extended objectives, which requires the
    // per-objective relations to already be hydrated. In the lightweight path
    // there is nothing to merge yet, so running it would be a no-op at best;
    // inheritance is (re)applied lazily per objective during hydration instead.
    return apiLoadObjectives();
  }

  /**
   * Hydrate ONE objective's heavy relations on demand: its coverages, benchmarks,
   * and each benchmark's results + benchmark-coverages. Idempotent — an objective
   * that is already hydrated returns immediately.
   */
  async hydrateObjective(objective: Objective): Promise<void> {
    if (objective.__hydrated) return;

    const [coverages, benchmarks] = await Promise.all([
      apiLoadCoverages(objective.boxId),
      apiLoadBenchmarks(objective.boxId)
    ]);

    await Promise.all(
      benchmarks.map(async (benchmark) => {
        const [results, benchmarkCoverages] = await Promise.all([
          apiLoadResults(benchmark.id),
          apiLoadBenchmarkCoverages(benchmark.id)
        ]);
        benchmark.results = results;
        benchmark.coverages = benchmarkCoverages;
      })
    );

    objective.coverages = coverages;
    objective.benchmarks = benchmarks;
    objective.resultCount = benchmarks.reduce(
      (sum, benchmark) => sum + benchmark.results.length,
      0
    );
    objective.__hydrated = true;
  }

  async loadCoverages(objectiveBoxId: string): Promise<Coverage[]> {
    return apiLoadCoverages(objectiveBoxId);
  }

  async loadBenchmarkCoverages(benchmarkId: string): Promise<Coverage[]> {
    return apiLoadBenchmarkCoverages(benchmarkId);
  }

  async loadBenchmarks(objectiveBoxId: string): Promise<Benchmark[]> {
    return apiLoadBenchmarks(objectiveBoxId);
  }

  async loadResults(benchmarkId: string): Promise<Result[]> {
    return apiLoadResults(benchmarkId);
  }

  async createObjective(input: ObjectiveCreationInput): Promise<string> {
    const { typeNftId, objectPointer, content } = buildObjectiveOpinion(input);
    if (!/^[0-9a-fA-F]{4,}$/.test(typeNftId)) {
      throw new Error('Objective Type NFT id is still a placeholder; mint it and set it in src/lib/registry/core.mjs');
    }
    const txId = await create_opinion(
      'https://api.ergoplatform.com',
      input.tokenAmount ?? 1,
      typeNftId,
      objectPointer,
      true,
      content,
      LOCKED,
      getMainBox((input as any).mainBox, 'objective')
    );

    if (!txId) {
      throw new ApiError('Failed to create objective on-chain.', 'CREATE_OBJECTIVE_FAILED');
    }

    return txId;
  }

  async createCoverage(input: CoverageCreationInput): Promise<string> {
    const { typeNftId, objectPointer, content } = buildCoverageOpinion(input);
    const txId = await create_opinion(
      'https://api.ergoplatform.com',
      input.tokenAmount ?? 1,
      typeNftId,
      objectPointer,
      true,
      content,
      LOCKED,
      getMainBox(input.mainBox, 'coverage')
    );

    if (!txId) {
      throw new ApiError('Failed to create coverage on-chain.', 'CREATE_COVERAGE_FAILED');
    }

    return txId;
  }

  async createBenchmark(input: BenchmarkCreationInput): Promise<string> {
    const { typeNftId, objectPointer, content } = buildBenchmarkOpinion(input);
    const txId = await create_opinion(
      'https://api.ergoplatform.com',
      input.tokenAmount ?? 1,
      typeNftId,
      objectPointer,
      true,
      content,
      LOCKED,
      getMainBox(input.mainBox, 'benchmark')
    );

    if (!txId) {
      throw new ApiError('Failed to create benchmark on-chain.', 'CREATE_BENCHMARK_FAILED');
    }

    return txId;
  }

  async createResult(input: ResultCreationInput): Promise<string> {
    const { typeNftId, objectPointer, content } = buildResultOpinion(input);
    const txId = await create_opinion(
      'https://api.ergoplatform.com',
      input.tokenAmount ?? 1,
      typeNftId,
      objectPointer,
      true,
      content,
      LOCKED,
      getMainBox(input.mainBox, 'result')
    );

    if (!txId) {
      throw new ApiError('Failed to create result on-chain.', 'CREATE_RESULT_FAILED');
    }

    return txId;
  }

  async createServiceData(input: ServiceInfoCreationInput): Promise<string> {
    // R5 = service id; R9 = the spec fragment (object) OR a blake2b hash string
    // pointing at the content in `sources`. create_opinion accepts either.
    const txId = await create_opinion(
      'https://api.ergoplatform.com',
      input.tokenAmount ?? 1,
      SERVICE_DATA_TYPE_ID,
      input.serviceId,
      true,
      input.content,
      LOCKED,
      getMainBox(input.mainBox, 'service data')
    );

    if (!txId) {
      throw new ApiError('Failed to create service data on-chain.', 'CREATE_SERVICE_DATA_FAILED');
    }

    return txId;
  }

  async createServiceMetadata(input: ServiceInfoCreationInput): Promise<string> {
    const txId = await create_opinion(
      'https://api.ergoplatform.com',
      input.tokenAmount ?? 1,
      SERVICE_METADATA_TYPE_ID,
      input.serviceId,
      true,
      input.content,
      LOCKED,
      getMainBox(input.mainBox, 'service metadata')
    );

    if (!txId) {
      throw new ApiError('Failed to create service metadata on-chain.', 'CREATE_SERVICE_METADATA_FAILED');
    }

    return txId;
  }

  async createStrictDefinition(input: StrictDefinitionCreationInput): Promise<string> {
    // Strict Definitions are self-contained (R5 empty — no object pointer).
    const txId = await create_opinion(
      'https://api.ergoplatform.com',
      input.tokenAmount ?? 1,
      STRICT_DEFINITION_TYPE_ID,
      '',
      true,
      input.content,
      LOCKED,
      getMainBox(input.mainBox, 'strict definition')
    );

    if (!txId) {
      throw new ApiError('Failed to create strict definition on-chain.', 'CREATE_STRICT_DEFINITION_FAILED');
    }

    return txId;
  }

  async createTrustFramework(input: TrustFrameworkCreationInput): Promise<string> {
    // DTF boxes point at their Strict Definition via R5 (object_pointer).
    const txId = await create_opinion(
      'https://api.ergoplatform.com',
      input.tokenAmount ?? 1,
      DEPENDENCY_TRUST_FRAMEWORK_TYPE_ID,
      input.strictDefinitionBoxId,
      true,
      input.content,
      LOCKED,
      getMainBox(input.mainBox, 'trust framework')
    );

    if (!txId) {
      throw new ApiError('Failed to create trust framework on-chain.', 'CREATE_TRUST_FRAMEWORK_FAILED');
    }

    return txId;
  }
}

/** Singleton Ergo data provider instance. */
export const ergoProvider = new ErgoDataProvider();
