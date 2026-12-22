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
  ContentSourceOffer,
  NetworkDefinitionCreationInput,
  TrustFrameworkCreationInput,
  DescriptorClaim,
  DescriptorClaimCreationInput,
  ObjectiveArtifact,
  ObjectiveArtifactCreationInput,
  PageComment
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
  buildNetworkDefinitionOpinion,
  buildTrustFrameworkOpinion,
  loadDescriptorClaims,
  loadObjectiveArtifacts,
  buildArtifactOpinion,
  objectOfId,
  bytesToHex
} from './registry/core.mjs';
import { createFileSourceContentStore } from 'source-application';
import { MAX_IMAGE_BYTES } from './landing';
import { topicOfId } from './forumTopic';
import { claimPlanOf } from './descriptorClaims';
import { parseReserveBox, publishOpinionWithSigner, NautilusSigner } from './registry/opinionTx.mjs';
import { EXPLORER_API, hydrateReputations } from './api';
import { offerFileSource, writeStore } from './contentStore';

/**
 * Opinions are written by `create_opinion` of sigma-reputation-system (see
 * src/lib/registry/opinionTx.mjs): R4 = the digest of the formal of the type, R5 = the
 * object bytes, R6 = (locked, (object_digest, content_digest)), no data input. A benchmark and a result are always in
 * mode id. An objective, a network definition and the other contents are in mode id when
 * they have more than 2048 bytes. In mode id the publisher can give a link: after the
 * opinion, the registry publishes a file-source of the content with it (source-application).
 *
 * The boxes are not locked: a publisher can change the content of its own opinion. The identity of an entity is its content or formal id, not a box id, so a top-up of a
 * box (which changes the box id) does not break a reference.
 */
const LOCKED = false;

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

async function publish(
  plan: any,
  tokenAmount: number | undefined,
  mainBox: unknown,
  entityName: string,
  code: string,
  contentSource?: ContentSourceOffer
): Promise<string> {
  const reserve = getReserve(mainBox, entityName);
  const result = await publishOpinionWithSigner(new NautilusSigner(), EXPLORER_API, reserve, plan, tokenAmount ?? 1, {
    contentStore: writeStore
  });
  if (result?.kind !== 'submitted' || !result.txId) {
    throw new ApiError(`Failed to create ${entityName} on-chain.`, code);
  }
  if (contentSource && plan.mode === 'id') {
    try {
      await offerFileSource(plan.content, contentSource, EXPLORER_API);
    } catch (e) {
      // The opinion is published. Only the offer of the file-source failed.
      console.warn(`The ${entityName} is published, but its file-source is not:`, e);
    }
  }
  return result.txId;
}

const opts = { positive: true, locked: LOCKED };

const imageStore = createFileSourceContentStore({ explorerUri: EXPLORER_API, maxBytes: MAX_IMAGE_BYTES });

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
    return publish(buildObjectiveOpinion({ ...input, source: input.sourceHash }, opts), input.tokenAmount, input.mainBox, 'objective', 'CREATE_OBJECTIVE_FAILED', input.contentSource);
  }

  async createCoverage(input: CoverageCreationInput): Promise<string> {
    return publish(buildCoverageOpinion(input, opts), input.tokenAmount, input.mainBox, 'coverage', 'CREATE_COVERAGE_FAILED');
  }

  async createBenchmark(input: BenchmarkCreationInput): Promise<string> {
    return publish(buildBenchmarkOpinion({ ...input, source: input.sourceHash }, opts), input.tokenAmount, input.mainBox, 'benchmark', 'CREATE_BENCHMARK_FAILED', input.contentSource);
  }

  async createResult(input: ResultCreationInput): Promise<string> {
    return publish(buildResultOpinion({ ...input, source: input.sourceHash }, opts), input.tokenAmount, input.mainBox, 'result', 'CREATE_RESULT_FAILED', input.contentSource);
  }

  async createServiceData(input: ServiceInfoCreationInput): Promise<string> {
    // The content is the bytes of a serialized celaut.Service fragment: `{ contentHex }`.
    const plan = buildServiceDataOpinion({ serviceId: input.serviceId, contentHex: String(input.content?.contentHex ?? '') }, opts);
    return publish(plan, input.tokenAmount, input.mainBox, 'service data', 'CREATE_SERVICE_DATA_FAILED', input.contentSource);
  }

  async createServiceMetadata(input: ServiceInfoCreationInput): Promise<string> {
    const plan = buildServiceMetadataOpinion({ serviceId: input.serviceId, content: input.content }, opts);
    return publish(plan, input.tokenAmount, input.mainBox, 'service metadata', 'CREATE_SERVICE_METADATA_FAILED', input.contentSource);
  }

  async createNetworkDefinition(input: NetworkDefinitionCreationInput): Promise<string> {
    // R5 = the digest of the canonical bytes of the formal of the network.
    const { name, prose, formal } = input.content;
    const plan = buildNetworkDefinitionOpinion(
      { name, prose, formal: { actions: formal.actions, peer_discovery: formal.peerDiscovery, protocol: formal.protocol } },
      opts
    );
    return publish(plan, input.tokenAmount, input.mainBox, 'network definition', 'CREATE_NETWORK_DEFINITION_FAILED', input.contentSource);
  }

  async createTrustFramework(input: TrustFrameworkCreationInput): Promise<string> {
    // R5 = the id of the network definition.
    const plan = buildTrustFrameworkOpinion(
      { networkId: input.networkId, networkFormal: input.networkFormal, actions: input.content.actions },
      opts
    );
    return publish(plan, input.tokenAmount, input.mainBox, 'trust framework', 'CREATE_TRUST_FRAMEWORK_FAILED', input.contentSource);
  }

  async loadDescriptorClaims(formalId?: string): Promise<DescriptorClaim[]> {
    return loadDescriptorClaims(formalId, EXPLORER_API) as Promise<DescriptorClaim[]>;
  }

  async createDescriptorClaim(input: DescriptorClaimCreationInput): Promise<string> {
    const plan = claimPlanOf(input, { locked: LOCKED });
    return publish(plan, input.tokenAmount, input.mainBox, 'claim', 'CREATE_DESCRIPTOR_CLAIM_FAILED');
  }

  async loadObjectiveArtifacts(objectiveId: string): Promise<ObjectiveArtifact[]> {
    const artifacts = (await loadObjectiveArtifacts(objectiveId, EXPLORER_API)) as ObjectiveArtifact[];
    await hydrateReputations(artifacts.flatMap((a) => a.opinions));
    return artifacts;
  }

  async createObjectiveArtifact(input: ObjectiveArtifactCreationInput): Promise<string> {
    const plan = buildArtifactOpinion(input, { positive: input.positive, locked: LOCKED });
    return publish(plan, input.tokenAmount, input.mainBox, 'artifact', 'CREATE_ARTIFACT_FAILED');
  }

  async loadArtifactBytes(fileId: string): Promise<Uint8Array | null> {
    return imageStore.resolve(bytesToHex(objectOfId(fileId)));
  }

  async loadPageComments(thingId: string): Promise<PageComment[]> {
    // Loaded here and not at the top: the import of the library at start breaks the app.
    const { fetchComments } = await import('forum-application');
    const comments = (await fetchComments(topicOfId(thingId))).map((c) => ({
      id: c.id,
      profileId: c.authorProfileTokenId,
      // The library gives safe HTML. A parsed document runs nothing, and the page takes its text.
      text: new DOMParser().parseFromString(c.text, 'text/html').body.textContent?.trim() ?? '',
      positive: c.sentiment,
      reputation: 0,
      timestamp: c.timestamp,
      isSpam: c.isSpam
    }));
    await hydrateReputations(comments);
    return comments;
  }
}

/** Singleton Ergo data provider instance. */
export const ergoProvider = new ErgoDataProvider();
