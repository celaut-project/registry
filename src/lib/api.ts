/**
 * API/data layer for Celaut Registry.
 * Handles chain queries, box parsing, and demo data.
 *
 * The live read path is `src/lib/registry/core.mjs` (shared with the MCP server): the
 * new reputation proof layout, R4 = the digest of the formal of each opinion type
 * (descriptors/opinion_types/), R5 = the exact object bytes, R6 = (locked, (object_digest, content_digest)). This
 * module only adds the demo mode, the reputation of each profile and the content
 * resolver of mode id (source-application FILE_SOURCE boxes).
 */

import { get } from 'svelte/store';
import { demoMode } from './config';
import { fetchFileSourcesByHash, createFileSourceContentStore } from 'source-application';
import type {
  Objective,
  Coverage,
  Benchmark,
  Result,
  ServiceData,
  ServiceMetadata,
  NetworkDefinitionBox,
  TrustFrameworkBox
} from './types';
import {
  OPINION_TYPES,
  TYPE,
  isBlake2bId,
  setContentResolver,
  loadProofReputation,
  applyObjectiveInheritance as coreApplyObjectiveInheritance,
  loadObjectives as coreLoadObjectives,
  loadCoverages as coreLoadCoverages,
  loadBenchmarkCoverages as coreLoadBenchmarkCoverages,
  loadBenchmarks as coreLoadBenchmarks,
  loadResults as coreLoadResults,
  loadNetworkDefinitions as coreLoadNetworkDefinitions,
  loadNetworkDefinition as coreLoadNetworkDefinition,
  loadTrustFrameworks as coreLoadTrustFrameworks,
  loadServiceData as coreLoadServiceData,
  loadServiceMetadata as coreLoadServiceMetadata
} from './registry/core.mjs';
import { networkSpecFromFormal, type NetworkDefinitionContent } from './networkDefinition';

// ── Constants ────────────────────────────────────────────────────────────────

export const EXPLORER_API = 'https://api.ergoplatform.com';

/**
 * The opinion types (name -> {id, r4Hex}). Single source of truth: the descriptor
 * files, through `src/lib/registry/opinionTypes.generated.mjs`. No Type NFT.
 */
export { OPINION_TYPES, TYPE };

/** Derive the architecture string from a decoded Service Data content object (demo data). */
function deriveArchitecture(content: Record<string, unknown> | null | undefined): string | undefined {
  const c = content || {};
  if (c.container && typeof c.container === 'object') {
    const arch = (c.container as Record<string, unknown>).architecture;
    if (typeof arch === 'string') return arch;
  }
  return typeof c.architecture === 'string' ? c.architecture : undefined;
}

// ── Utilities ────────────────────────────────────────────────────────────────

/** Convert a UTF-8 string to its hex representation. */
export function toHex(str: string): string {
  return Array.from(new TextEncoder().encode(str))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Format a service ID for display — show truncated hash in monospace style. */
export function formatServiceId(serviceId?: string, boxId?: string): string {
  const id = serviceId || boxId || '';
  if (!id) return 'Unknown';
  if (id.length <= 16) return id;
  return `${id.slice(0, 8)}...${id.slice(-6)}`;
}

/** Format a source id or hash for display — truncated with ellipsis. */
export function formatSourceHash(hash: string): string {
  if (!hash) return '';
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-8)}`;
}

/** The digest part of an id `<type>:<digest>` (or the text itself if it has no colon). */
function digestOf(idOrDigest: string): string {
  const at = idOrDigest.lastIndexOf(':');
  return at >= 0 ? idOrDigest.slice(at + 1) : idOrDigest;
}

// ── Content of mode id ───────────────────────────────────────────────────────
//
// A box in mode id holds only the blake2b-256 digest of its content in R9. A benchmark
// and a result are always in this mode, and so is an objective of more than 2048 bytes.
// The bytes come from the ContentStore of source-application: it asks for the opinions
// of the type file-source of that digest, downloads their links, and gives the first bytes
// whose digest is the one asked. The core accepts them only if their digest is R9.

setContentResolver(createFileSourceContentStore({ explorerUri: EXPLORER_API }).resolve);

// ── Reputation Hydration ─────────────────────────────────────────────────────
//
// The reputation of a profile is the ERG held by the boxes of its proof token in the
// new contract (core.loadProofReputation). The library function
// calculate_reputation read the old contract, so they are not used.

const reputationCache = new Map<string, Promise<number>>();

/**
 * Hydrate `.reputation` on a list of entities that have a `profileId`.
 * Mutates entities in-place and returns the same array. Safe to call with
 * an empty array.
 */
export async function hydrateReputations<T extends { profileId: string; reputation?: number }>(
  entities: T[],
): Promise<T[]> {
  for (const e of entities) {
    let p = reputationCache.get(e.profileId);
    if (!p) {
      p = loadProofReputation(e.profileId, EXPLORER_API).catch(() => 0);
      reputationCache.set(e.profileId, p);
    }
    e.reputation = await p;
  }
  return entities;
}

/** Clear the cached reputations. Useful for forcing fresh reputation lookups. */
export function clearProfileCache(): void {
  reputationCache.clear();
}

function demoProfileId(seed: string): string {
  return `demo-profile-${seed.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

function demoReputationFor(profileId: string): number {
  let total = 0;
  for (const char of profileId) total = (total + char.charCodeAt(0)) % 29;
  // Real reputation (calculate_reputation) is burned ERG in nanoERG. Scale the
  // demo seed up to the same magnitude so demo numbers render as a sensible
  // handful of ERGs (1–29 ERG) instead of raw nanoERG dust.
  return (total + 1) * 1e9;
}

/**
 * Merge coverages and benchmarks from the objectives that each objective extends. The one
 * implementation is in `registry/core.mjs` (the MCP server uses it too); it marks what
 * is inherited with `inheritedFrom`.
 */
export function applyObjectiveInheritance(objectives: Objective[]): Objective[] {
  return coreApplyObjectiveInheritance(objectives) as Objective[];
}

/**
 * Demo authoring shapes — the *input* shapes used inside getDemoObjectives().
 * They omit the bookkeeping fields (`profileId`, `reputation`) that
 * `enrichDemoObjectives` fills in deterministically downstream.
 */
type DemoResult = Omit<Result, 'profileId' | 'reputation'>;
type DemoBenchmark = Omit<Benchmark, 'profileId' | 'reputation' | 'results'> & {
  results: DemoResult[];
};
type DemoCoverage = Omit<Coverage, 'profileId' | 'reputation'>;
type DemoObjectiveInput = Omit<Partial<Objective>, 'coverages' | 'benchmarks'> & {
  boxId: string;
  coverages: DemoCoverage[];
  benchmarks: DemoBenchmark[];
};

/**
 * Inflate demo objectives authored in the current native types.ts shape — assign
 * deterministic demo profileIds + reputations to every Objective / Coverage /
 * Benchmark / Result so the UI has stable, deduped on-chain-ish identifiers.
 *
 * Demo authoring rules (no legacy compat — Josemi 2026-06-19):
 *   - Each Benchmark MUST declare `caseDescriptors[]` (may be empty) and
 *     `performanceMetrics[]` (must be non-empty).
 *   - Each Result MUST carry `data: CaseExecutionData[]` (one or more cases)
 *     with `metricsValues.length === performanceMetrics.length` and
 *     `caseMeta.length === caseDescriptors.length`.
 *   - `formal` is required on Objective (use "" if no JSON schema yet).
 */
function enrichDemoObjectives(rawObjectives: DemoObjectiveInput[]): Objective[] {
  return rawObjectives.map((objective, objectiveIndex) => {
    const objectiveProfileId = demoProfileId(`objective-${objectiveIndex + 1}-${objective.boxId}`);

    return {
      // Demo data: the demo key is the objective id (live data uses the id of the formal).
      id: objective.id ?? objective.boxId,
      boxId: objective.boxId,
      profileId: objectiveProfileId,
      name: objective.name ?? 'Unnamed Objective',
      prose: objective.prose ?? '',
      formal: objective.formal ?? '',
      tags: objective.tags ?? [],
      domain: objective.domain ?? '',
      extends: objective.extends ?? [],
      sourceHash: objective.sourceHash,
      reputation: demoReputationFor(objectiveProfileId),
      resultCount: 0, // computed below
      coverages: objective.coverages.map((coverage) => {
        const profileId = demoProfileId(`coverage-${coverage.serviceId || coverage.boxId}`);
        return {
          boxId: coverage.boxId,
          profileId,
          serviceId: coverage.serviceId,
          reputation: demoReputationFor(profileId)
        } as Coverage;
      }),
      benchmarks: objective.benchmarks.map((benchmark, benchmarkIndex) => {
        const benchmarkProfileId = demoProfileId(`benchmark-${objective.boxId}-${benchmark.id}-${benchmarkIndex + 1}`);
        return {
          id: benchmark.id,
          profileId: benchmarkProfileId,
          objectiveId: objective.id ?? objective.boxId,
          name: benchmark.name,
          description: benchmark.description,
          caseDescriptors: benchmark.caseDescriptors,
          performanceMetrics: benchmark.performanceMetrics,
          sourceHash: benchmark.sourceHash,
          reputation: demoReputationFor(benchmarkProfileId),
          coverages: (benchmark.coverages ?? []).map((coverage) => {
            const coverageProfileId = demoProfileId(`bench-coverage-${coverage.serviceId || coverage.boxId}`);
            return {
              boxId: coverage.boxId,
              profileId: coverageProfileId,
              serviceId: coverage.serviceId,
              benchmarkId: benchmark.id,
              reputation: demoReputationFor(coverageProfileId)
            } as Coverage;
          }),
          results: benchmark.results.map((result) => {
            const resultProfileId = demoProfileId(`result-${result.serviceId}-${result.id}`);
            return {
              id: result.id,
              profileId: resultProfileId,
              benchmarkId: benchmark.id,
              serviceId: result.serviceId,
              data: result.data.map((c) => ({
                caseMeta: [...c.caseMeta],
                metricsValues: [...c.metricsValues]
              })),
              notes: result.notes ?? '',
              timestamp: result.timestamp,
              sourceHash: result.sourceHash,
              reputation: demoReputationFor(resultProfileId)
            } as Result;
          })
        } as Benchmark;
      })
    };
  }).map((objective) => {
    objective.resultCount = objective.benchmarks.reduce((sum, b) => sum + b.results.length, 0);
    return objective;
  });
}
// ── Chain Queries ────────────────────────────────────────────────────────────

/**
 * Load objectives from the Ergo blockchain: one per objective id (the id of its
 * formal), with the opinions of many publishers grouped and weighed.
 */
export async function loadObjectives(): Promise<Objective[]> {
  const raw = await coreLoadObjectives(EXPLORER_API);
  const objectives: Objective[] = raw.map((o: any) => ({
    id: o.id,
    boxId: o.boxId,
    profileId: o.profileId,
    name: o.name,
    prose: o.prose,
    formal: o.formal,
    tags: o.tags,
    domain: o.domain,
    extends: o.extends,
    sourceHash: o.source,
    weight: o.weight,
    opinions: o.opinions,
    mode: o.mode,
    coverages: [],
    benchmarks: [],
    resultCount: 0,
    reputation: 0,
    // Lightweight load: relations are empty until hydrateObjective() fetches them.
    __hydrated: false,
    creationHeight: o.creationHeight
  }));
  await hydrateReputations(objectives);
  return applyObjectiveInheritance(objectives);
}

/**
 * Load *objective* coverages for a given objective id: objective-coverage opinions
 * (one per service, weighed) plus the services of positive results of its benchmarks.
 * Benchmark runners are a different type (see `loadBenchmarkCoverages`).
 */
export async function loadCoverages(objectiveId: string): Promise<Coverage[]> {
  const coverages = (await coreLoadCoverages(objectiveId, EXPLORER_API)) as Coverage[];
  await hydrateReputations(coverages);
  return coverages;
}

/** Load the services that run a Benchmark (benchmark-runner opinions). */
export async function loadBenchmarkCoverages(benchmarkId: string): Promise<Coverage[]> {
  const runners = (await coreLoadBenchmarkCoverages(benchmarkId, EXPLORER_API)) as Coverage[];
  await hydrateReputations(runners);
  return runners;
}

/** Load benchmarks for a given objective id. */
export async function loadBenchmarks(objectiveId: string): Promise<Benchmark[]> {
  const raw = await coreLoadBenchmarks(objectiveId, EXPLORER_API);
  const benchmarks: Benchmark[] = raw.map((b: any) => ({
    ...b,
    sourceHash: b.source,
    results: [],
    coverages: [],
    reputation: 0
  }));
  await hydrateReputations(benchmarks);
  return benchmarks;
}

/**
 * Load results for a given benchmark id. With the benchmark, a case whose lengths do
 * not match its case descriptors and metrics is dropped.
 */
export async function loadResults(benchmarkId: string, benchmark?: Benchmark): Promise<Result[]> {
  const raw = await coreLoadResults(benchmarkId, EXPLORER_API, { benchmark });
  const results: Result[] = raw.map((r: any) => ({ ...r, sourceHash: r.source, reputation: 0 }));
  await hydrateReputations(results);
  return results;
}

// ── Network definitions & Trust Frameworks ───────────────────────────────────

/** The box of the UI for a network definition that the core read (the formal as a spec). */
function networkBoxOf(d: any): NetworkDefinitionBox | null {
  const formal = networkSpecFromFormal(d.formal);
  if (!formal) return null;
  const content: NetworkDefinitionContent = { name: d.name, prose: d.prose, formal };
  return { id: d.id, boxId: d.boxId, profileId: d.profileId, content, reputation: 0 };
}

/** Load all network definitions, one per network id (the id of the canonical bytes of its formal). */
export async function loadNetworkDefinitions(): Promise<NetworkDefinitionBox[]> {
  if (get(demoMode)) return getDemoNetworkDefinitions();
  const items = (await coreLoadNetworkDefinitions(EXPLORER_API))
    .map(networkBoxOf)
    .filter((d: NetworkDefinitionBox | null): d is NetworkDefinitionBox => d !== null);
  await hydrateReputations(items);
  return items;
}

/** Load one network definition by its id (a search by R5, not a box lookup). */
export async function loadNetworkDefinition(networkId: string): Promise<NetworkDefinitionBox | null> {
  if (get(demoMode)) return getDemoNetworkDefinitions().find((d) => d.id === networkId) ?? null;
  if (!isBlake2bId(networkId)) return null;
  try {
    const d = await coreLoadNetworkDefinition(networkId, EXPLORER_API);
    const box = d ? networkBoxOf(d) : null;
    if (!box) return null;
    const [item] = await hydrateReputations([box]);
    return item ?? null;
  } catch {
    return null;
  }
}

/** Load the Dependency Trust Frameworks of a network definition (R5 = its id). */
export async function loadTrustFrameworks(networkId: string): Promise<TrustFrameworkBox[]> {
  if (get(demoMode)) return getDemoTrustFrameworks(networkId);
  const definition = await coreLoadNetworkDefinition(networkId, EXPLORER_API);
  const items = (await coreLoadTrustFrameworks(networkId, EXPLORER_API, { definition })).map((f: any) => ({
    ...f,
    reputation: 0
  })) as TrustFrameworkBox[];
  await hydrateReputations(items);
  return items;
}

// ── Service info (metadata + data) ─────────────────────────────────────────────
//
// Both types are opinions about a service id (R5 = Hash.type then Hash.value of the id `<type>:<digest>`).
// The mode is R6.content_digest: inline (R9 = the content) or id (R9 = the blake2b-256 digest of
// the content, resolved through source-application FILE_SOURCE boxes).

/** Load the service-data opinions (a serialized celaut.Service fragment) for a service id. */
export async function loadServiceData(serviceId: string): Promise<ServiceData[]> {
  if (get(demoMode)) return getDemoServiceData(serviceId);
  const items = (await coreLoadServiceData(serviceId, EXPLORER_API)).map((d: any) => ({ ...d, reputation: 0 })) as ServiceData[];
  await hydrateReputations(items);
  return items;
}

/** Load the descriptive metadata (name / description / tags) for a service id. */
export async function loadServiceMetadata(serviceId: string): Promise<ServiceMetadata[]> {
  if (get(demoMode)) return getDemoServiceMetadata(serviceId);
  const items = (await coreLoadServiceMetadata(serviceId, EXPLORER_API)).map((d: any) => ({ ...d, reputation: 0 })) as ServiceMetadata[];
  await hydrateReputations(items);
  return items;
}

/**
 * The source-application FILE_SOURCE entries for a content digest (mode id) or a
 * source id `<type>:<digest>`. Empty when nothing is found.
 */
export async function resolveServiceInfoSources(digestOrId: string) {
  const digest = digestOf(digestOrId);
  if (!/^[0-9a-f]{64}$/.test(digest)) return [];
  try {
    return (await fetchFileSourcesByHash(digest, EXPLORER_API)) ?? [];
  } catch {
    return [];
  }
}

// ── Demo data: network definitions, Trust Frameworks, Service info ────────────

/** Representative demo network definitions for demo mode. */
function getDemoNetworkDefinitions(): NetworkDefinitionBox[] {
  const defs: NetworkDefinitionBox[] = [
    {
      id: 'demo-network-001',
      boxId: 'demo-network-001',
      profileId: demoProfileId('network-celaut-comm'),
      content: {
        name: 'celaut comm domain',
        prose:
          'The native celaut communication domain — gRPC over the celaut-v1 protocol. Services that carry this network descriptor accept celaut calls via the gRPC transport stack and resolve peers through environment-variable injection provided by the nodo executor.',
        formal: {
            protocol: 'grpc/celaut-v1',
            peerDiscovery: 'environment_variable',
            actions: {
              send_request: 'Issue a unary gRPC call to a peer service resolved via the nodo-injected address.',
              receive_response: 'Accept and decode the unary gRPC response returned by the peer.',
              stream_data: 'Open a bidirectional gRPC stream to exchange a sequence of messages with a peer.'
            }
        }
      },
      reputation: demoReputationFor(demoProfileId('network-celaut-comm'))
    },
    {
      id: 'demo-network-002',
      boxId: 'demo-network-002',
      profileId: demoProfileId('network-ergo-explorer'),
      content: {
        name: 'ergo explorer rest',
        prose:
          'The public Ergo Explorer REST API (api.ergoplatform.com). Services that reference this network make outbound HTTPS requests to the Explorer for box lookups, transaction broadcasting, and chain state queries. Peer discovery is static (the well-known base URL).',
        formal: {
            protocol: 'https/rest-json',
            peerDiscovery: 'static',
            actions: {
              query_boxes: 'Fetch UTXO boxes by address, token, or box id from the Explorer REST API.',
              broadcast_tx: 'Submit a signed transaction to the network through the Explorer endpoint.',
              get_block_info: 'Read block headers and chain state (height, difficulty) from the Explorer.'
            }
        }
      },
      reputation: demoReputationFor(demoProfileId('network-ergo-explorer'))
    },
    {
      id: 'demo-network-003',
      boxId: 'demo-network-003',
      profileId: demoProfileId('network-ipfs-content'),
      content: {
        name: 'ipfs content addressing',
        prose:
          'IPFS content-addressed networking. Services that reference this network fetch or publish blobs by CID using the IPFS DHT. Celaut uses IPFS hashes as service identifiers, so any service that resolves its own binary this way participates in this network.',
        formal: {
            protocol: 'ipfs/bitswap',
            peerDiscovery: 'dht',
            actions: {
              fetch_content: 'Retrieve a content-addressed blob by CID over the IPFS bitswap exchange.',
              publish_content: 'Pin and announce a blob to the DHT so other peers can resolve it by CID.',
              resolve_cid: 'Look up which peers can serve a given CID through the IPFS DHT.'
            }
        }
      },
      reputation: demoReputationFor(demoProfileId('network-ipfs-content'))
    }
  ];
  return defs;
}

/** Demo trust frameworks for each demo network. */
function getDemoTrustFrameworks(networkId: string): TrustFrameworkBox[] {
  // Each demo network gets one trust framework.
  const map: Record<string, TrustFrameworkBox> = {
    'demo-network-001': {
      boxId: 'demo-dtf-001',
      profileId: demoProfileId('dtf-celaut-comm'),
      networkId: 'demo-network-001',
      actions: [
        { name: 'send_request',     trust: 1, access: 1 },
        { name: 'receive_response', trust: 1, access: 1 },
        { name: 'stream_data',      trust: 2, access: 1 }
      ],
      reputation: demoReputationFor(demoProfileId('dtf-celaut-comm'))
    },
    'demo-network-002': {
      boxId: 'demo-dtf-002',
      profileId: demoProfileId('dtf-ergo-explorer'),
      networkId: 'demo-network-002',
      actions: [
        { name: 'query_boxes',    trust: 2, access: 2 },
        { name: 'broadcast_tx',   trust: 1, access: 2 },
        { name: 'get_block_info', trust: 2, access: 2 }
      ],
      reputation: demoReputationFor(demoProfileId('dtf-ergo-explorer'))
    },
    'demo-network-003': {
      boxId: 'demo-dtf-003',
      profileId: demoProfileId('dtf-ipfs'),
      networkId: 'demo-network-003',
      actions: [
        { name: 'fetch_content',   trust: 1, access: 1 },
        { name: 'publish_content', trust: 2, access: 1 },
        { name: 'resolve_cid',     trust: 1, access: 1 }
      ],
      reputation: demoReputationFor(demoProfileId('dtf-ipfs'))
    }
  };
  const fw = map[networkId];
  return fw ? [fw] : [];
}

/** Demo functional service data for demo service IDs. */
function getDemoServiceData(serviceId: string): ServiceData[] {
  const demoMap: Record<string, Omit<ServiceData, 'boxId' | 'profileId' | 'serviceId' | 'reputation'>> = {
    'QmXf39bC4F7dNK2PwAjQgHh1Vy8cZ9b2a': {
      mode: 'inline',
      content: { container: { architecture: 'x86_64', entrypoint: ['/service'] }, api: [{ port: 8080, transport: ['grpc'], protocol: ['celaut-v1'] }], network: ['network:celaut-comm-domain'] },
      container: { architecture: 'x86_64', entrypoint: ['/service'] },
      api: [{ port: 8080, transport: ['grpc'], protocol: ['celaut-v1'] }],
      network: ['network:celaut-comm-domain'],
      architecture: 'x86_64'
    },
    'QmR7kL5mTnWqP3xJvE8uYs4dFa6wN9c3b': {
      mode: 'inline',
      content: { container: { architecture: 'x86_64', entrypoint: ['/agent'] }, api: [{ port: 9090, transport: ['grpc'], protocol: ['celaut-v1'] }], network: ['network:celaut-comm-domain', 'network:ergo-explorer-rest'] },
      container: { architecture: 'x86_64', entrypoint: ['/agent'] },
      api: [{ port: 9090, transport: ['grpc'], protocol: ['celaut-v1'] }],
      network: ['network:celaut-comm-domain', 'network:ergo-explorer-rest'],
      architecture: 'x86_64'
    },
    'QmT4nP8vLkR2WxJ6sC9mUq5eHb3yZd7f1': {
      mode: 'inline',
      content: { container: { architecture: 'aarch64', entrypoint: ['/bin/service'] }, api: [{ port: 8080, transport: ['grpc'], protocol: ['celaut-v1'] }], network: ['network:celaut-comm-domain'] },
      container: { architecture: 'aarch64', entrypoint: ['/bin/service'] },
      api: [{ port: 8080, transport: ['grpc'], protocol: ['celaut-v1'] }],
      network: ['network:celaut-comm-domain'],
      architecture: 'aarch64'
    },
    'QmW9xK3pNfD4VyL8tB2mRa6jUc5gYe1h4': {
      mode: 'id',
      contentDigest: 'a1b2c3d4e5f6789012345678901234567890123456789012345678901234abcd',
      content: {}
    }
  };
  const data = demoMap[serviceId];
  if (!data) return [];
  const profileId = demoProfileId(`service-data-${serviceId}`);
  return [{
    boxId: `demo-svcdata-${serviceId.slice(0, 8)}`,
    profileId,
    serviceId,
    reputation: demoReputationFor(profileId),
    ...data
  }];
}

/** Demo descriptive service metadata for demo service IDs. */
function getDemoServiceMetadata(serviceId: string): ServiceMetadata[] {
  const demoMap: Record<string, { name: string; description: string; tags: string[] }> = {
    'QmXf39bC4F7dNK2PwAjQgHh1Vy8cZ9b2a': {
      name: 'AlphaXAU Optimizer',
      description: 'Risk-adjusted XAU/BTC trading agent using multi-regime detection and dynamic position sizing. Verifiable via on-chain result proofs.',
      tags: ['trading', 'gold', 'bitcoin', 'risk-management', 'ergo-native']
    },
    'QmR7kL5mTnWqP3xJvE8uYs4dFa6wN9c3b': {
      name: 'ErgoQuant Pairs',
      description: 'Statistical arbitrage between XAU and BTC with Ergo-native settlement. Focuses on mean-reversion signals with reputation-weighted position limits.',
      tags: ['arbitrage', 'quant', 'ergo-native', 'pairs-trading']
    },
    'QmT4nP8vLkR2WxJ6sC9mUq5eHb3yZd7f1': {
      name: 'Trend Follower v2',
      description: 'Momentum-based trend following across commodity pairs. Lower Sharpe ratio offset by broader market coverage.',
      tags: ['momentum', 'trend', 'commodity']
    },
    'QmW9xK3pNfD4VyL8tB2mRa6jUc5gYe1h4': {
      name: 'Hedgebot Lite',
      description: 'Lightweight delta-neutral hedge bot. Source spec published off-chain via source-application registry.',
      tags: ['hedge', 'delta-neutral', 'lightweight']
    },
    'QmJ5wN8kFpL3VyR2tC7mXq9eDf4bZa6h3': {
      name: 'Latency Zero',
      description: 'Sub-millisecond execution service optimized for MEV protection on centralized-decentralized arbitrage routes.',
      tags: ['latency', 'mev', 'arbitrage', 'high-frequency']
    }
  };
  const md = demoMap[serviceId];
  if (!md) return [];
  const profileId = demoProfileId(`service-meta-${serviceId}`);
  return [{
    boxId: `demo-svcmeta-${serviceId.slice(0, 8)}`,
    profileId,
    serviceId,
    mode: 'inline',
    content: md,
    name: md.name,
    description: md.description,
    tags: md.tags,
    reputation: demoReputationFor(profileId)
  }];
}


// ── Demo Data ────────────────────────────────────────────────────────────────

/**
 * Single-metric, descriptor-less benchmark shape. Used for the demo objectives
 * that semantically measure ONE thing across UNDIFFERENTIATED runs (e.g.
 * "Sharpe ratio", "F1 score"). Keeps authoring concise while still producing
 * native multi-case shape — every result lifts to `data: [{ caseMeta: [],
 * metricsValues: [value] }]`.
 *
 * For genuinely multi-dimensional benchmarks (see objective demo-008) author the
 * caseDescriptors / performanceMetrics / data arrays directly.
 */
function singleMetricBenchmark(opts: {
  id: string;
  objectiveId: string;
  name: string;
  description: string;
  metricName: string;
  higherIsBetter: boolean;
  sourceHash?: string;
  /** Coverages targeting this benchmark (services suggested to test it). */
  coverages?: Array<{ boxId: string; serviceId: string }>;
  results: Array<{ id: string; serviceId: string; value: number; notes?: string; timestamp: number; sourceHash?: string }>;
}): Benchmark {
  return {
    id: opts.id,
    profileId: '', // filled in by enrichDemoObjectives
    objectiveId: opts.objectiveId,
    name: opts.name,
    description: opts.description,
    caseDescriptors: [],
    performanceMetrics: [{ name: opts.metricName, description: opts.description, unit: 'count', higherIsBetter: opts.higherIsBetter }],
    sourceHash: opts.sourceHash,
    coverages: (opts.coverages ?? []).map((c) => ({
      boxId: c.boxId,
      profileId: '', // filled in by enrichDemoObjectives
      serviceId: c.serviceId,
      benchmarkId: opts.id,
      reputation: 0
    })),
    results: opts.results.map((r) => ({
      id: r.id,
      profileId: '', // filled in by enrichDemoObjectives
      benchmarkId: opts.id,
      serviceId: r.serviceId,
      data: [{ caseMeta: [], metricsValues: [r.value] }],
      notes: r.notes ?? '',
      timestamp: r.timestamp,
      sourceHash: r.sourceHash
    }))
  };
}

/** Demo objectives for local development and fallback when chain is unavailable. */
export function getDemoObjectives(): Objective[] {
  const rawObjectives: DemoObjectiveInput[] = [
    // ── Objective 1a: XAU/BTC by Author A ──
    {
      boxId: 'demo-001',
      name: 'Optimal XAU/BTC Performance',
      prose: 'Maximize risk-adjusted returns on the XAU/BTC pair using on-chain verifiable strategies. Agents must demonstrate consistent alpha generation across bull and bear regimes with transparent position tracking.',
      tags: ['trading', 'gold', 'bitcoin', 'risk-management'],
      domain: 'finance',
      extends: [],
      sourceHash: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2',
      coverages: [
        { boxId: 'cov-001', serviceId: 'QmXf39bC4F7dNK2PwAjQgHh1Vy8cZ9b2a' },
        { boxId: 'cov-002', serviceId: 'QmR7kL5mTnWqP3xJvE8uYs4dFa6wN9c3b' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-001',
          objectiveId: 'demo-001',
          name: 'Sharpe Ratio (30d rolling)',
          description: 'Measures risk-adjusted return over a 30-day rolling window. Higher Sharpe ratios indicate better risk-adjusted performance.',
          metricName: 'sharpe_ratio',
          higherIsBetter: true,
          sourceHash: 'b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3',
          coverages: [
            { boxId: 'bcov-001', serviceId: 'QmXf39bC4F7dNK2PwAjQgHh1Vy8cZ9b2a' },
            { boxId: 'bcov-002', serviceId: 'QmP2sV7hWnR9xK4tL6mDc8eFj3bYa5z1q' }
          ],
          results: [
            { id: 'res-001', serviceId: 'QmXf39bC4F7dNK2PwAjQgHh1Vy8cZ9b2a', value: 2.41, notes: 'Consistent alpha over 30d window', timestamp: 1734134400 },
            { id: 'res-002', serviceId: 'QmR7kL5mTnWqP3xJvE8uYs4dFa6wN9c3b', value: 1.87, notes: 'Good but higher drawdowns', timestamp: 1733529600 },
            { id: 'res-003', serviceId: 'QmT4nP8vLkR2WxJ6sC9mUq5eHb3yZd7f1', value: 1.52, timestamp: 1732924800 },
            { id: 'res-004', serviceId: 'QmW9xK3pNfD4VyL8tB2mRa6jUc5gYe1h4', value: 0.94, notes: 'Underperformed in bear phase', timestamp: 1732320000 }
          ]
        }),
        singleMetricBenchmark({
          id: 'bench-002',
          objectiveId: 'demo-001',
          name: 'Max Drawdown',
          description: 'Maximum observed loss from peak to trough. Lower is better — measures worst-case risk.',
          metricName: 'max_drawdown_pct',
          higherIsBetter: false,
          results: [
            { id: 'res-005', serviceId: 'QmXf39bC4F7dNK2PwAjQgHh1Vy8cZ9b2a', value: 4.2, notes: 'Tight risk management', timestamp: 1734134400 },
            { id: 'res-006', serviceId: 'QmR7kL5mTnWqP3xJvE8uYs4dFa6wN9c3b', value: 8.7, timestamp: 1733529600 },
            { id: 'res-007', serviceId: 'QmT4nP8vLkR2WxJ6sC9mUq5eHb3yZd7f1', value: 12.3, notes: 'High volatility exposure', timestamp: 1732924800 }
          ]
        })
      ],
      resultCount: 7
    },
    // ── Objective 1b: XAU/BTC by Author B (same topic, different author) ──
    {
      boxId: 'demo-001b',
      name: 'Optimal XAU/BTC Performance',
      prose: 'Gold-Bitcoin pair trading optimization with focus on low-latency execution and MEV protection. Targets sub-second arbitrage across centralized and decentralized venues.',
      tags: ['trading', 'gold', 'bitcoin', 'arbitrage', 'mev'],
      domain: 'finance',
      extends: ['demo-001'],
      coverages: [
        { boxId: 'cov-010', serviceId: 'QmJ5wN8kFpL3VyR2tC7mXq9eDf4bZa6h3' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-010',
          objectiveId: 'demo-001b',
          name: 'Execution Latency',
          description: 'Average order execution latency in milliseconds. Lower is better.',
          metricName: 'latency_ms',
          higherIsBetter: false,
          results: [
            { id: 'res-020', serviceId: 'QmJ5wN8kFpL3VyR2tC7mXq9eDf4bZa6h3', value: 42, notes: 'Sub-50ms consistently', timestamp: 1734220800 },
            { id: 'res-021', serviceId: 'QmXf39bC4F7dNK2PwAjQgHh1Vy8cZ9b2a', value: 187, timestamp: 1733616000 },
            { id: 'res-022', serviceId: 'QmR7kL5mTnWqP3xJvE8uYs4dFa6wN9c3b', value: 310, notes: 'Slow bridge delays', timestamp: 1733011200 }
          ]
        })
      ],
      resultCount: 3
    },
    // ── Objective 2: Sat-sorter ──
    {
      boxId: 'demo-002',
      name: 'Sat-sorter',
      prose: 'Sort and classify UTXOs by satoshi value for optimal fee management. Agents should minimize transaction costs while maintaining privacy guarantees through intelligent UTXO selection and consolidation.',
      tags: ['utxo', 'optimization', 'fees', 'privacy'],
      domain: 'infrastructure',
      extends: [],
      sourceHash: '7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b',
      coverages: [
        { boxId: 'cov-003', serviceId: 'QmP2rV6nKdF8WxL4tA9mYq3eBs5jUc7g2' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-003',
          objectiveId: 'demo-002',
          name: 'Fee Savings (%)',
          description: 'Percentage of fees saved compared to naive UTXO selection. Higher is better.',
          metricName: 'fee_savings_pct',
          higherIsBetter: true,
          results: [
            { id: 'res-008', serviceId: 'QmP2rV6nKdF8WxL4tA9mYq3eBs5jUc7g2', value: 34.2, notes: 'Optimal for large UTXO sets', timestamp: 1734307200 },
            { id: 'res-009', serviceId: 'QmL8tK4pMfE3VxR6sB7nWq2eDc9jYa5h1', value: 28.7, timestamp: 1733702400 },
            { id: 'res-010', serviceId: 'QmN6wR3pLdG9VyT5tC4mXs8eHf2bZa7k4', value: 19.1, notes: 'Simple greedy approach', timestamp: 1733097600 }
          ]
        })
      ],
      resultCount: 3
    },
    // ── Objective 3: Sentiment Analysis ──
    {
      boxId: 'demo-003',
      name: 'On-chain Sentiment Analysis',
      prose: 'Classify community sentiment from forum discussions, social media, and on-chain governance proposals into structured signals. Must handle multi-language input and provide confidence scores with explainability.',
      tags: ['nlp', 'sentiment', 'community', 'governance'],
      domain: 'analytics',
      extends: ['demo-001'],
      sourceHash: '1122334455667788990011223344556677889900aabbccddeeff00112233445566',
      coverages: [],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-004',
          objectiveId: 'demo-003',
          name: 'Classification Accuracy',
          description: 'Accuracy on the Celaut Sentiment Corpus v2 test set. Higher is better.',
          metricName: 'accuracy',
          higherIsBetter: true,
          results: [
            { id: 'res-011', serviceId: 'QmV3xK7pNdF2WyL9tB6mRa4jUc8eHb1g5', value: 0.891, notes: 'Fine-tuned on crypto corpus', timestamp: 1734048000 },
            { id: 'res-012', serviceId: 'QmU8wP4pMfE6VxR3sC9nYq5eDf7bZa2h8', value: 0.834, timestamp: 1733443200 },
            { id: 'res-013', serviceId: 'QmS5tL2pKdG4VyT8tA7mWq6eHc3jYa9k1', value: 0.762, notes: 'Base model, no fine-tuning', timestamp: 1732838400 }
          ]
        })
      ],
      resultCount: 3
    },
    // ── Objective 4: MEV Detection ──
    {
      boxId: 'demo-004',
      name: 'MEV Detection & Prevention',
      prose: 'Detect and prevent miner extractable value (MEV) attacks including front-running, sandwich attacks, and transaction reordering on Ergo and EVM chains. Agents must provide real-time mempool monitoring and transaction shielding.',
      tags: ['mev', 'security', 'mempool', 'front-running'],
      domain: 'security',
      extends: ['demo-003'],
      coverages: [
        { boxId: 'cov-004', serviceId: 'QmA3xK8pNfD7WyL2tB5mRa9jUc4eHb6g1' },
        { boxId: 'cov-005', serviceId: 'QmB7wP5pMdE9VxR1sC3nYq8eDf2bZa4h6' },
        { boxId: 'cov-006', serviceId: 'QmC2tL9pKdG6VyT4tA1mWq3eHc7jYa5k8' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-005',
          objectiveId: 'demo-004',
          name: 'Detection Rate',
          description: 'Percentage of MEV attacks correctly detected in test mempool. Higher is better.',
          metricName: 'detection_rate_pct',
          higherIsBetter: true,
          results: [
            { id: 'res-014', serviceId: 'QmA3xK8pNfD7WyL2tB5mRa9jUc4eHb6g1', value: 96.8, notes: 'Near-perfect detection', timestamp: 1734220800, sourceHash: 'deadbeef01234567890abcdef01234567890abcdef01234567890abcdef012345' },
            { id: 'res-015', serviceId: 'QmB7wP5pMdE9VxR1sC3nYq8eDf2bZa4h6', value: 93.1, timestamp: 1733616000 },
            { id: 'res-016', serviceId: 'QmC2tL9pKdG6VyT4tA1mWq3eHc7jYa5k8', value: 89.4, notes: 'Misses some subtle sandwich attacks', timestamp: 1733011200 },
            { id: 'res-023', serviceId: 'QmD9xR6pLfE5WyT3tB8mYq2eDf1bZa7h9', value: 84.7, timestamp: 1732406400 },
            { id: 'res-024', serviceId: 'QmE4wK1pMdG8VxR7sC6nWq5eHc3jYa2k5', value: 79.2, notes: 'Rule-based only', timestamp: 1731801600 }
          ]
        })
      ],
      resultCount: 5
    },
    // ── Objective 4b: MEV Detection by Author B (same topic, different author) ──
    {
      boxId: 'demo-004b',
      name: 'MEV Detection & Prevention',
      prose: 'Comprehensive MEV protection suite for Ergo-based DEXes. Focuses on sandwich attack prevention with configurable slippage bounds and private mempool routing.',
      tags: ['mev', 'security', 'dex', 'ergo'],
      domain: 'security',
      extends: ['demo-004'],
      coverages: [
        { boxId: 'cov-011', serviceId: 'QmF8tN3pKfD2WxL5tA4mRq7eBs6jUc9g1' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-011',
          objectiveId: 'demo-004b',
          name: 'False Positive Rate',
          description: 'Percentage of legitimate transactions incorrectly flagged as MEV. Lower is better.',
          metricName: 'false_positive_pct',
          higherIsBetter: false,
          results: [
            { id: 'res-025', serviceId: 'QmF8tN3pKfD2WxL5tA4mRq7eBs6jUc9g1', value: 0.3, notes: 'Very low false positives', timestamp: 1734307200 },
            { id: 'res-026', serviceId: 'QmA3xK8pNfD7WyL2tB5mRa9jUc4eHb6g1', value: 1.2, timestamp: 1733702400 },
            { id: 'res-027', serviceId: 'QmB7wP5pMdE9VxR1sC3nYq8eDf2bZa4h6', value: 2.8, notes: 'Aggressive detection settings', timestamp: 1733097600 }
          ]
        })
      ],
      resultCount: 3
    },
    // ── Objective 5: Cross-Chain Liquidity Routing ──
    {
      boxId: 'demo-005',
      name: 'Cross-Chain Liquidity Routing',
      prose: 'Find optimal liquidity paths across decentralized exchanges on Ergo, Ethereum, and Cardano. Agents must account for slippage, bridge fees, gas costs, and execution latency to maximize net output for multi-hop swaps.',
      tags: ['defi', 'liquidity', 'routing', 'cross-chain', 'dex'],
      domain: 'finance',
      extends: ['demo-004'],
      coverages: [
        { boxId: 'cov-007', serviceId: 'QmG5xK2pNdF9WyL7tB3mRa1jUc6eHb4g8' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-006',
          objectiveId: 'demo-005',
          name: 'Routing Efficiency',
          description: 'Percentage of optimal output achieved on standard test routes. Higher is better.',
          metricName: 'efficiency_pct',
          higherIsBetter: true,
          results: [
            { id: 'res-017', serviceId: 'QmG5xK2pNdF9WyL7tB3mRa1jUc6eHb4g8', value: 97.1, timestamp: 1734134400 },
            { id: 'res-018', serviceId: 'QmH9wP6pMdE3VxR5sC8nYq4eDf9bZa1h2', value: 91.4, notes: 'Misses some multi-hop paths', timestamp: 1733529600 },
            { id: 'res-019', serviceId: 'QmI4tL7pKdG1VyT2tA6mWq9eHc5jYa3k7', value: 84.8, notes: 'Single-chain only', timestamp: 1732924800 }
          ]
        })
      ],
      resultCount: 3
    },
    // ── Objective 6: Smart Contract Scanner ──
    {
      boxId: 'demo-006',
      name: 'Smart Contract Vulnerability Scanner',
      prose: 'Automated audit of ErgoScript and Plutus smart contracts for common vulnerability patterns: integer overflow, replay attacks, box value manipulation, and register injection. Must generate detailed reports with severity scoring and remediation steps.',
      tags: ['audit', 'ergoscript', 'vulnerability', 'smart-contracts'],
      domain: 'security',
      extends: ['demo-005'],
      sourceHash: 'c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4',
      coverages: [
        { boxId: 'cov-008', serviceId: 'QmK1xK5pNfD4WyL9tB2mRa8jUc3eHb7g6' },
        { boxId: 'cov-009', serviceId: 'QmL6wP9pMdE7VxR4sC1nYq6eDf5bZa8h3' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-007',
          objectiveId: 'demo-006',
          name: 'Vulnerability Detection F1',
          description: 'F1 score on the Celaut Contract Vulnerability Corpus. Higher is better.',
          metricName: 'f1_score',
          higherIsBetter: true,
          sourceHash: 'd4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5',
          results: [
            { id: 'res-028', serviceId: 'QmK1xK5pNfD4WyL9tB2mRa8jUc3eHb7g6', value: 0.923, notes: 'Strong on ErgoScript patterns', timestamp: 1734134400, sourceHash: 'e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6' },
            { id: 'res-029', serviceId: 'QmL6wP9pMdE7VxR4sC1nYq6eDf5bZa8h3', value: 0.889, timestamp: 1733529600 },
            { id: 'res-030', serviceId: 'QmM3tL4pKdG9VyT6tA5mWq1eHc8jYa2k9', value: 0.831, notes: 'Misses register injection', timestamp: 1732924800 }
          ]
        })
      ],
      resultCount: 3
    },
    // ── Stress Test: Image Classification — 3 different authors, same objective name ──
    // ── Objective 7a: Image Classification by Author A ──
    {
      boxId: 'demo-img-001',
      name: 'Image Classification',
      prose: 'General-purpose image classification service supporting ImageNet-1k categories. Optimized for throughput on GPU clusters with batch inference support and automatic model selection.',
      tags: ['vision', 'classification', 'imagenet', 'gpu'],
      domain: 'analytics',
      extends: [],
      sourceHash: 'f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7',
      coverages: [
        { boxId: 'cov-img-001', serviceId: 'QmImg1A2B3C4D5E6F7G8H9I0J1K2L3M4N' },
        { boxId: 'cov-img-002', serviceId: 'QmImg2B3C4D5E6F7G8H9I0J1K2L3M4N5O' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-img-001',
          objectiveId: 'demo-img-001',
          name: 'Top-1 Accuracy (ImageNet-1k)',
          description: 'Top-1 classification accuracy on the ImageNet-1k validation set. Higher is better.',
          metricName: 'accuracy_pct',
          higherIsBetter: true,
          sourceHash: 'aa11bb22cc33dd44ee55ff66aa77bb88cc99dd00ee11ff22aa33bb44cc55dd66',
          results: [
            { id: 'res-img-001', serviceId: 'QmImg1A2B3C4D5E6F7G8H9I0J1K2L3M4N', value: 88.7, notes: 'ViT-L/14 backbone', timestamp: 1734307200 },
            { id: 'res-img-002', serviceId: 'QmImg2B3C4D5E6F7G8H9I0J1K2L3M4N5O', value: 85.3, notes: 'EfficientNet-B7', timestamp: 1733702400 },
            { id: 'res-img-003', serviceId: 'QmImg3C4D5E6F7G8H9I0J1K2L3M4N5O6P', value: 82.1, notes: 'ResNet-152', timestamp: 1733097600 },
            { id: 'res-img-004', serviceId: 'QmImg4D5E6F7G8H9I0J1K2L3M4N5O6P7Q', value: 79.8, notes: 'MobileNetV3 — lightweight', timestamp: 1732492800 },
            { id: 'res-img-005', serviceId: 'QmImg5E6F7G8H9I0J1K2L3M4N5O6P7Q8R', value: 76.4, notes: 'Custom CNN', timestamp: 1731888000 }
          ]
        }),
        singleMetricBenchmark({
          id: 'bench-img-002',
          objectiveId: 'demo-img-001',
          name: 'Inference Speed',
          description: 'Average inference time per image in milliseconds on an A100 GPU. Lower is better.',
          metricName: 'latency_ms',
          higherIsBetter: false,
          results: [
            { id: 'res-img-006', serviceId: 'QmImg4D5E6F7G8H9I0J1K2L3M4N5O6P7Q', value: 2.1, notes: 'MobileNet — blazing fast', timestamp: 1734307200 },
            { id: 'res-img-007', serviceId: 'QmImg2B3C4D5E6F7G8H9I0J1K2L3M4N5O', value: 8.4, notes: 'Batch=1', timestamp: 1733702400 },
            { id: 'res-img-008', serviceId: 'QmImg1A2B3C4D5E6F7G8H9I0J1K2L3M4N', value: 15.2, notes: 'ViT-L — larger model', timestamp: 1733097600 },
            { id: 'res-img-009', serviceId: 'QmImg3C4D5E6F7G8H9I0J1K2L3M4N5O6P', value: 11.8, timestamp: 1732492800 }
          ]
        })
      ],
      resultCount: 9
    },
    // ── Objective 7b: Image Classification by Author B ──
    {
      boxId: 'demo-img-002',
      name: 'Image Classification',
      prose: 'Medical image classification specializing in radiology scans (X-ray, CT, MRI). HIPAA-compliant inference pipeline with explainability via GradCAM attention maps and confidence calibration.',
      tags: ['vision', 'classification', 'medical', 'radiology', 'explainability'],
      domain: 'analytics',
      extends: ['demo-img-001'],
      sourceHash: 'bb22cc33dd44ee55ff66aa77bb88cc99dd00ee11ff22aa33bb44cc55dd66ee77',
      coverages: [
        { boxId: 'cov-img-003', serviceId: 'QmMed1F7G8H9I0J1K2L3M4N5O6P7Q8R9S' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-img-003',
          objectiveId: 'demo-img-002',
          name: 'F1 Score (Chest X-ray)',
          description: 'F1 score on the CheXpert multi-label classification benchmark. Higher is better.',
          metricName: 'f1_score',
          higherIsBetter: true,
          results: [
            { id: 'res-img-010', serviceId: 'QmMed1F7G8H9I0J1K2L3M4N5O6P7Q8R9S', value: 0.912, notes: 'DenseNet-121 fine-tuned on CheXpert', timestamp: 1734307200 },
            { id: 'res-img-011', serviceId: 'QmImg1A2B3C4D5E6F7G8H9I0J1K2L3M4N', value: 0.847, notes: 'General ViT, not domain-tuned', timestamp: 1733702400 },
            { id: 'res-img-012', serviceId: 'QmImg5E6F7G8H9I0J1K2L3M4N5O6P7Q8R', value: 0.791, notes: 'Custom lightweight model', timestamp: 1733097600 }
          ]
        })
      ],
      resultCount: 3
    },
    // ── Objective 7c: Image Classification by Author C ──
    {
      boxId: 'demo-img-003',
      name: 'Image Classification',
      prose: 'Edge-optimized image classification for IoT and embedded devices. Sub-5ms inference on ARM Cortex-M7 with INT8 quantization. Targets industrial quality inspection and anomaly detection use cases.',
      tags: ['vision', 'classification', 'edge', 'iot', 'quantization'],
      domain: 'infrastructure',
      extends: ['demo-img-002'],
      coverages: [
        { boxId: 'cov-img-004', serviceId: 'QmEdge1G8H9I0J1K2L3M4N5O6P7Q8R9S0' },
        { boxId: 'cov-img-005', serviceId: 'QmEdge2H9I0J1K2L3M4N5O6P7Q8R9S0T1' },
        { boxId: 'cov-img-006', serviceId: 'QmEdge3I0J1K2L3M4N5O6P7Q8R9S0T1U2' }
      ],
      benchmarks: [
        singleMetricBenchmark({
          id: 'bench-img-004',
          objectiveId: 'demo-img-003',
          name: 'Accuracy (MVTec AD)',
          description: 'Classification accuracy on the MVTec Anomaly Detection dataset. Higher is better.',
          metricName: 'accuracy_pct',
          higherIsBetter: true,
          results: [
            { id: 'res-img-013', serviceId: 'QmEdge2H9I0J1K2L3M4N5O6P7Q8R9S0T1', value: 94.2, notes: 'PatchCore-based approach', timestamp: 1734307200 },
            { id: 'res-img-014', serviceId: 'QmEdge1G8H9I0J1K2L3M4N5O6P7Q8R9S0', value: 91.7, notes: 'INT8 quantized', timestamp: 1733702400 },
            { id: 'res-img-015', serviceId: 'QmEdge3I0J1K2L3M4N5O6P7Q8R9S0T1U2', value: 87.5, notes: 'TinyML model, very fast', timestamp: 1733097600 },
            { id: 'res-img-016', serviceId: 'QmImg1A2B3C4D5E6F7G8H9I0J1K2L3M4N', value: 96.8, notes: 'Cloud model — not edge-optimized', timestamp: 1732492800 }
          ]
        }),
        singleMetricBenchmark({
          id: 'bench-img-005',
          objectiveId: 'demo-img-003',
          name: 'Edge Inference Latency',
          description: 'Inference time per image in milliseconds on ARM Cortex-M7 (STM32H7). Lower is better.',
          metricName: 'latency_ms',
          higherIsBetter: false,
          results: [
            { id: 'res-img-017', serviceId: 'QmEdge1G8H9I0J1K2L3M4N5O6P7Q8R9S0', value: 3.2, notes: 'INT8, fully optimized', timestamp: 1734307200 },
            { id: 'res-img-018', serviceId: 'QmEdge3I0J1K2L3M4N5O6P7Q8R9S0T1U2', value: 4.8, notes: 'NanoNet architecture', timestamp: 1733702400 },
            { id: 'res-img-019', serviceId: 'QmEdge2H9I0J1K2L3M4N5O6P7Q8R9S0T1', value: 12.4, notes: 'FP32 — not quantized', timestamp: 1733097600 }
          ]
        })
      ],
      resultCount: 7
    },
    // ── Objective 8: LLM Inference — NATIVE multi-descriptor / multi-metric ──
    // Demonstrates the post-2026-06-18 tensor shape: each benchmark declares
    // caseDescriptors[] (problem axes) and performanceMetrics[] (measurement
    // axes), and each Result.data is a list of cases sweeping the descriptor
    // grid. The leaderboard groups these by descriptor tuple.
    {
      boxId: 'demo-008',
      name: 'LLM Inference Service',
      prose: 'Serve large-language-model completions with bounded latency, predictable cost, and reproducible quality. Agents must handle batched inference across varying context lengths and model sizes; results are reported per (model_size, context_tokens, batch_size) configuration so consumers can pick the best service for their workload.',
      tags: ['llm', 'inference', 'serving', 'gpu'],
      domain: 'analytics',
      extends: [],
      sourceHash: '8a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7008',
      coverages: [
        { boxId: 'cov-llm-a', serviceId: 'QmLLM-A-fast-gpu' },
        { boxId: 'cov-llm-b', serviceId: 'QmLLM-B-cheap-cpu' },
        { boxId: 'cov-llm-c', serviceId: 'QmLLM-C-balanced' }
      ],
      benchmarks: [
        {
          id: 'bench-llm-perf',
          objectiveId: 'demo-008',
          name: 'Inference Performance Grid',
          description: 'Latency, throughput, and cost across model size, context length, and batch size. Cases sweep a 2×3×2 grid; metrics are independent dimensions.',
          // NEW SHAPE: native multi-descriptor + multi-metric.
          caseDescriptors: [
            { name: 'model_size_b', description: 'Parameter count, in billions (7 or 70).', unit: 'billion' },
            { name: 'context_tokens', description: 'Prompt + completion tokens per request.', unit: 'count' },
            { name: 'batch_size', description: 'Concurrent requests per inference call.', unit: 'count' }
          ],
          performanceMetrics: [
            { name: 'latency_p50_ms', description: 'Median end-to-end request latency.', unit: 'millisecond', higherIsBetter: false },
            { name: 'throughput_tok_per_s', description: 'Decoded tokens per second per request.', unit: 'count', higherIsBetter: true },
            { name: 'cost_per_1k_tokens_usd', description: 'Billed cost per 1k output tokens.', unit: 'microdollar', higherIsBetter: false }
          ],
          results: [
            {
              id: 'res-llm-001',
              benchmarkId: 'bench-llm-perf',
              serviceId: 'QmLLM-A-fast-gpu',
              notes: 'A100 80GB cluster, vLLM 0.6 with paged-attention.',
              timestamp: 1734307200,
              data: [
                { caseMeta: [7,   512, 1],  metricsValues: [ 180,  92, 0.0009] },
                { caseMeta: [7,   512, 8],  metricsValues: [ 240, 380, 0.00045] },
                { caseMeta: [7,  2048, 1],  metricsValues: [ 520,  88, 0.0011] },
                { caseMeta: [7,  2048, 8],  metricsValues: [ 690, 360, 0.00055] },
                { caseMeta: [7,  8192, 1],  metricsValues: [1850,  72, 0.0017] },
                { caseMeta: [7,  8192, 8],  metricsValues: [2400, 290, 0.00085] },
                { caseMeta: [70,  512, 1],  metricsValues: [ 410,  41, 0.0042] },
                { caseMeta: [70,  512, 8],  metricsValues: [ 720, 165, 0.0021] },
                { caseMeta: [70, 2048, 1],  metricsValues: [1300,  38, 0.0055] },
                { caseMeta: [70, 2048, 8],  metricsValues: [2200, 145, 0.0027] },
                { caseMeta: [70, 8192, 1],  metricsValues: [5100,  29, 0.0091] },
                { caseMeta: [70, 8192, 8],  metricsValues: [7400, 110, 0.0046] }
              ]
            },
            {
              id: 'res-llm-002',
              benchmarkId: 'bench-llm-perf',
              serviceId: 'QmLLM-B-cheap-cpu',
              notes: 'Spot-priced CPU instances; cheap but slow.',
              timestamp: 1734307200,
              data: [
                { caseMeta: [7,   512, 1],  metricsValues: [1600,  12, 0.00012] },
                { caseMeta: [7,   512, 8],  metricsValues: [3200,  60, 0.00006] },
                { caseMeta: [7,  2048, 1],  metricsValues: [4900,  10, 0.00015] },
                { caseMeta: [7,  2048, 8],  metricsValues: [9800,  52, 0.00008] }
                // Larger sweeps OOM on CPU instances — intentionally missing
                // cases so the UI exercises the partial-coverage path.
              ]
            },
            {
              id: 'res-llm-003',
              benchmarkId: 'bench-llm-perf',
              serviceId: 'QmLLM-C-balanced',
              notes: 'H100 single-node; midrange cost.',
              timestamp: 1734307200,
              data: [
                { caseMeta: [7,   512, 1],  metricsValues: [ 140, 110, 0.0014] },
                { caseMeta: [7,   512, 8],  metricsValues: [ 200, 440, 0.0007] },
                { caseMeta: [7,  2048, 1],  metricsValues: [ 430, 105, 0.0017] },
                { caseMeta: [7,  2048, 8],  metricsValues: [ 600, 410, 0.00085] },
                { caseMeta: [7,  8192, 1],  metricsValues: [1500,  86, 0.0024] },
                { caseMeta: [7,  8192, 8],  metricsValues: [2100, 335, 0.0012] },
                { caseMeta: [70,  512, 1],  metricsValues: [ 320,  52, 0.0055] },
                { caseMeta: [70,  512, 8],  metricsValues: [ 580, 200, 0.0028] },
                { caseMeta: [70, 2048, 1],  metricsValues: [ 990,  48, 0.0072] },
                { caseMeta: [70, 2048, 8],  metricsValues: [1700, 180, 0.0036] },
                { caseMeta: [70, 8192, 1],  metricsValues: [3800,  36, 0.0118] },
                { caseMeta: [70, 8192, 8],  metricsValues: [5500, 138, 0.006] }
              ]
            },
            {
              id: 'res-llm-004',
              benchmarkId: 'bench-llm-perf',
              serviceId: 'QmLLM-C-balanced',
              notes: 'Same service, re-run with TensorRT-LLM build for a vouching duplicate.',
              timestamp: 1734393600,
              data: [
                { caseMeta: [7,   512, 1],  metricsValues: [ 130, 115, 0.0014] },
                { caseMeta: [7,  2048, 1],  metricsValues: [ 415, 108, 0.0017] },
                { caseMeta: [70, 2048, 1],  metricsValues: [ 960,  50, 0.0072] }
              ]
            }
          ]
        },
        {
          id: 'bench-llm-quality',
          objectiveId: 'demo-008',
          name: 'Quality Grid (MMLU + HumanEval)',
          description: 'Quality across model size on two evaluation suites. caseMeta = [model_size_b, eval_suite_id] where 0 = MMLU, 1 = HumanEval.',
          caseDescriptors: [
            { name: 'model_size_b', description: 'Parameter count, in billions.', unit: 'billion' },
            { name: 'eval_suite_id', description: '0 = MMLU (general knowledge), 1 = HumanEval (code).', unit: 'count' }
          ],
          performanceMetrics: [
            { name: 'accuracy_pct', description: 'Suite accuracy (%) — for code suites this is pass@1.', unit: 'percent', higherIsBetter: true },
            { name: 'std_err', description: 'Standard error of the accuracy estimate.', unit: 'count', higherIsBetter: false }
          ],
          results: [
            {
              id: 'res-llm-q-001',
              benchmarkId: 'bench-llm-quality',
              serviceId: 'QmLLM-A-fast-gpu',
              notes: 'Stock model snapshots.',
              timestamp: 1734307200,
              data: [
                { caseMeta: [7,  0], metricsValues: [62.4, 1.1] },
                { caseMeta: [7,  1], metricsValues: [34.7, 1.8] },
                { caseMeta: [70, 0], metricsValues: [78.9, 0.9] },
                { caseMeta: [70, 1], metricsValues: [62.1, 1.6] }
              ]
            },
            {
              id: 'res-llm-q-002',
              benchmarkId: 'bench-llm-quality',
              serviceId: 'QmLLM-C-balanced',
              notes: 'Same checkpoints, different harness build.',
              timestamp: 1734307200,
              data: [
                { caseMeta: [7,  0], metricsValues: [62.1, 1.2] },
                { caseMeta: [7,  1], metricsValues: [35.1, 1.7] },
                { caseMeta: [70, 0], metricsValues: [79.3, 0.8] },
                { caseMeta: [70, 1], metricsValues: [61.8, 1.5] }
              ]
            },
            {
              id: 'res-llm-q-003',
              benchmarkId: 'bench-llm-quality',
              serviceId: 'QmLLM-B-cheap-cpu',
              notes: 'CPU service only runs the 7B suite — 70B is intentionally absent.',
              timestamp: 1734307200,
              data: [
                { caseMeta: [7,  0], metricsValues: [61.9, 1.3] },
                { caseMeta: [7,  1], metricsValues: [33.4, 1.9] }
              ]
            }
          ]
        }
      ],
      resultCount: 7
    },
    // ── Objective: MoneyMaker (a tasteful little joke) ──
    // Hand the agent $100 and full autonomy; the only acceptance criterion is
    // ending with more money than it started with. Demonstrates a benchmark
    // that carries a real caseDescriptor (starting_capital_usd) alongside two
    // directional metrics.
    {
      boxId: 'demo-moneymaker',
      name: 'MoneyMaker',
      prose: 'You hand the agent exactly $100 and step away. It may do literally anything — trade, arbitrage, sell lemonade, write haikus for hire — under one ironclad rule: when the music stops, there must be more money than you started with. No strategy is prescribed; greed is the only spec. Losing the float is an automatic fail (and mildly embarrassing).',
      formal: '',
      tags: ['money', 'autonomy', 'trading', 'just-make-number-go-up'],
      domain: 'finance',
      extends: [],
      sourceHash: 'm0n3yc0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7m0n',
      coverages: [
        { boxId: 'cov-mm-001', serviceId: 'QmM0neyMaker9000xK2PwAjQgHh1Vy8cZ9b2a' },
        { boxId: 'cov-mm-002', serviceId: 'QmGetRichOrDie7dNK2tL6mDc8eFj3bYa5z1q' }
      ],
      benchmarks: [
        {
          id: 'bench-mm-001',
          objectiveId: 'demo-moneymaker',
          name: 'Return on the $100 Float',
          description: 'Start the agent with a fixed cash float (the case descriptor) and let it run for a day. Net profit in USD is what matters; we also clock how long it took to double the money.',
          caseDescriptors: [
            { name: 'starting_capital_usd', description: 'The cash float the agent is handed at t=0, in USD.', unit: 'microdollar' }
          ],
          performanceMetrics: [
            { name: 'net_profit_usd', description: 'USD left over the starting float at end of day. Higher is better.', unit: 'microdollar', higherIsBetter: true },
            { name: 'time_to_double_hours', description: 'Hours until the float doubled (capped at 24 if never). Lower is better.', unit: 'count', higherIsBetter: false }
          ],
          results: [
            {
              id: 'res-mm-001',
              benchmarkId: 'bench-mm-001',
              serviceId: 'QmM0neyMaker9000xK2PwAjQgHh1Vy8cZ9b2a',
              notes: 'Flipped the float into a meme coin at exactly the right minute. Will not replicate.',
              timestamp: 1734307200,
              data: [
                { caseMeta: [100], metricsValues: [248.5, 3.5] },
                { caseMeta: [1000], metricsValues: [1810.0, 6.0] }
              ]
            },
            {
              id: 'res-mm-002',
              benchmarkId: 'bench-mm-001',
              serviceId: 'QmGetRichOrDie7dNK2tL6mDc8eFj3bYa5z1q',
              notes: 'Sold AI-generated haikus to other agents. Slow but never dipped below break-even.',
              timestamp: 1733702400,
              data: [
                { caseMeta: [100], metricsValues: [12.0, 24.0] }
              ]
            }
          ]
        },
        singleMetricBenchmark({
          id: 'bench-mm-002',
          objectiveId: 'demo-moneymaker',
          name: 'Did Not Lose It All Rate',
          description: 'Share of runs that ended at or above the starting float. The whole point of the objective, really. Higher is better.',
          metricName: 'survival_rate_pct',
          higherIsBetter: true,
          results: [
            { id: 'res-mm-003', serviceId: 'QmM0neyMaker9000xK2PwAjQgHh1Vy8cZ9b2a', value: 82.0, notes: 'Bold, occasionally rugged', timestamp: 1734307200 },
            { id: 'res-mm-004', serviceId: 'QmGetRichOrDie7dNK2tL6mDc8eFj3bYa5z1q', value: 99.0, notes: 'Boring. Profitable. Beloved.', timestamp: 1733702400 }
          ]
        })
      ],
      resultCount: 5
    }
  ];

  return enrichDemoObjectives(rawObjectives);
}
