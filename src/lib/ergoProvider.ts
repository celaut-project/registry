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
import {
  buildObjectiveOpinion,
  buildCoverageOpinion,
  buildBenchmarkOpinion,
  buildResultOpinion,
  buildServiceDataOpinion,
  buildServiceMetadataOpinion,
  buildStrictDefinitionOpinion,
  buildTrustFrameworkOpinion
} from './registry/core.mjs';
import { parseReserveBox, publishOpinionWithSigner, nautilusSigner } from './registry/proofTx.mjs';

/**
 * Opinions are written in the layout of the new reputation proof contract (R4 = the
 * digest of the formal of the type, R5 = the exact object bytes, R6 = (locked, id),
 * no data input) by src/lib/registry/proofTx.mjs. The reputation-system library still
 * writes the old layout, so it is not used to write. Writes are off until the new
 * script is accepted (see proofTx.mjs).
 *
 * The boxes are locked: a locked box keeps its object, content and polarity. The
 * identity of an entity is its content or formal id, not a box id, so a top-up of a
 * box (which changes the box id) does not break a reference.
 */
const LOCKED = true;

/** The reserve box of the proof that pays the opinion (an RPBox, or a raw box). */
function getReserve(inputMainBox: unknown, entityName: string) {
  if (!inputMainBox) {
    throw new ApiError(
      `A main reputation box is required to create ${entityName} on-chain.`,
      'MISSING_MAIN_BOX'
    );
  }
  const raw = (inputMainBox as { box?: unknown }).box ?? inputMainBox;
  return parseReserveBox(raw);
}

async function publish(plan: any, tokenAmount: number | undefined, mainBox: unknown, entityName: string, code: string): Promise<string> {
  const reserve = getReserve(mainBox, entityName);
  const result = await publishOpinionWithSigner(nautilusSigner, reserve, plan, tokenAmount ?? 1);
  if (result?.kind !== 'submitted' || !result.txId) {
    throw new ApiError(`Failed to create ${entityName} on-chain.`, code);
  }
  return result.txId;
}

const opts = { positive: true, locked: LOCKED };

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
      apiLoadCoverages(objective.id),
      apiLoadBenchmarks(objective.id)
    ]);

    await Promise.all(
      benchmarks.map(async (benchmark) => {
        const [results, benchmarkCoverages] = await Promise.all([
          apiLoadResults(benchmark.id, benchmark),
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

  async loadCoverages(objectiveId: string): Promise<Coverage[]> {
    return apiLoadCoverages(objectiveId);
  }

  async loadBenchmarkCoverages(benchmarkId: string): Promise<Coverage[]> {
    return apiLoadBenchmarkCoverages(benchmarkId);
  }

  async loadBenchmarks(objectiveId: string): Promise<Benchmark[]> {
    return apiLoadBenchmarks(objectiveId);
  }

  async loadResults(benchmarkId: string): Promise<Result[]> {
    return apiLoadResults(benchmarkId);
  }

  async createObjective(input: ObjectiveCreationInput): Promise<string> {
    return publish(buildObjectiveOpinion({ ...input, source: input.sourceHash }, opts), input.tokenAmount, input.mainBox, 'objective', 'CREATE_OBJECTIVE_FAILED');
  }

  async createCoverage(input: CoverageCreationInput): Promise<string> {
    return publish(buildCoverageOpinion(input, opts), input.tokenAmount, input.mainBox, 'coverage', 'CREATE_COVERAGE_FAILED');
  }

  async createBenchmark(input: BenchmarkCreationInput): Promise<string> {
    return publish(buildBenchmarkOpinion({ ...input, source: input.sourceHash }, opts), input.tokenAmount, input.mainBox, 'benchmark', 'CREATE_BENCHMARK_FAILED');
  }

  async createResult(input: ResultCreationInput): Promise<string> {
    return publish(buildResultOpinion({ ...input, source: input.sourceHash }, opts), input.tokenAmount, input.mainBox, 'result', 'CREATE_RESULT_FAILED');
  }

  async createServiceData(input: ServiceInfoCreationInput): Promise<string> {
    // The content is the bytes of a serialized celaut.Service fragment: `{ contentHex }`.
    const plan = buildServiceDataOpinion({ serviceId: input.serviceId, contentHex: String(input.content?.contentHex ?? '') }, opts);
    return publish(plan, input.tokenAmount, input.mainBox, 'service data', 'CREATE_SERVICE_DATA_FAILED');
  }

  async createServiceMetadata(input: ServiceInfoCreationInput): Promise<string> {
    const plan = buildServiceMetadataOpinion({ serviceId: input.serviceId, content: input.content }, opts);
    return publish(plan, input.tokenAmount, input.mainBox, 'service metadata', 'CREATE_SERVICE_METADATA_FAILED');
  }

  async createStrictDefinition(input: StrictDefinitionCreationInput): Promise<string> {
    // R5 = the id of the formal of the definition.
    const plan = buildStrictDefinitionOpinion({ content: input.content }, opts);
    return publish(plan, input.tokenAmount, input.mainBox, 'strict definition', 'CREATE_STRICT_DEFINITION_FAILED');
  }

  async createTrustFramework(input: TrustFrameworkCreationInput): Promise<string> {
    // R5 = the id of the network strict definition.
    const plan = buildTrustFrameworkOpinion(
      { definitionId: input.definitionId, networkFormal: input.networkFormal, actions: input.content.actions },
      opts
    );
    return publish(plan, input.tokenAmount, input.mainBox, 'trust framework', 'CREATE_TRUST_FRAMEWORK_FAILED');
  }
}

/** Singleton Ergo data provider instance. */
export const ergoProvider = new ErgoDataProvider();
