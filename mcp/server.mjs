#!/usr/bin/env node
/**
 * Celaut Registry MCP server.
 *
 * Exposes the data-fetching surface of the Celaut Registry over MCP stdio
 * transport, and the publish tools of mcp/publish.mjs (they use create_opinion of
 * sigma-reputation-system; see src/lib/registry/opinionTx.mjs).
 *
 * This file is deliberately THIN: every `load_*` function lives in the shared,
 * framework-agnostic registry core at `src/lib/registry/core.mjs` (the same
 * module the web app draws its opinion types from). The server here only maps
 * those functions onto MCP tools — it does not re-implement the data layer, so
 * the two can never drift apart.
 *
 * Data source: Ergo Explorer mainnet (override via `CELAUT_EXPLORER_API`). The
 * search key is the template hash of the new reputation contract and R4 = the
 * digest of the formal of each opinion type (descriptors/opinion_types/).
 *
 * Run: `npm run mcp`
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from '@modelcontextprotocol/sdk/types.js';

import {
  OPINION_TYPES,
  REPUTATION_TREE_HASH,
  REPUTATION_PROTOCOL_ID,
  loadObjectives,
  loadCoverages,
  loadBenchmarks,
  loadResults,
  loadObjectiveTree,
  loadBenchmarkCoverages,
  loadServiceData,
  loadServiceMetadata,
  loadNetworkDefinitions,
  loadNetworkDefinition,
  loadTrustFrameworks,
  loadDescriptorClaims,
  loadObjectiveArtifacts,
  ARTIFACT_ROLES,
  ARTIFACT_MEDIA_TYPES
} from '../src/lib/registry/core.mjs';
import { describeOpinionTypes, listTypes, computeTypeId } from './types.mjs';

// ── MCP tool registry ──────────────────────────────────────────────────────

const ID = (what) => ({
  type: 'string',
  description: `${what}: an id <Hash.type>:<Hash.value> in base 16 (an objective, a network and a benchmark have the hash blake2b-256: 64 hex, a colon, 64 hex). It is not a box id.`
});
const NETWORK_FORMAL = {
  type: 'object',
  description: 'The formal of a network: { actions: { <action name>: <text> }, peer_discovery: <text>, protocol: <text> }.',
  properties: {
    actions: { type: 'object', additionalProperties: { type: 'string' } },
    peer_discovery: { type: 'string' },
    protocol: { type: 'string' }
  },
  required: ['actions', 'peer_discovery', 'protocol'],
  additionalProperties: false
};
const PUBLISH_COMMON = {
  mainBoxId: { type: 'string', description: 'Hex box id of the reserve box of your proof (R5 = its proof token id), in the new contract.' },
  address: { type: 'string', description: 'External signing only (no WALLET_SEED): the P2PK address that funds the transaction. Defaults to env WALLET_ADDRESS.' },
  tokenAmount: { type: 'number', description: 'Proof tokens to give to the opinion: its weight (default 1).' },
  positive: { type: 'boolean', description: 'Polarity (R8). Default true. false is a negative opinion (a dispute).' },
  locked: { type: 'boolean', description: 'R6 locked (default true).' },
  mode: { type: 'string', enum: ['inline', 'id'], description: 'R6 content_digest (mode). Default: inline if the content has 2048 bytes or less, else id (R9 = the blake2b-256 digest; you must make the content bytes available by that digest). A benchmark and a result are always in mode id.' }
};
const SERVICE_ID = ID('The service id, with its hash type');

const FORMAL_ID = (what) => ID(`${what} (64 hex, a colon, 64 hex)`);

const TOOLS = [
  {
    name: 'load_objective_artifacts',
    description: 'The images that opinions give to an objective (cover, logo, gallery), with positive and negative opinions. It gives the file id of each image, not its bytes.',
    inputSchema: { type: 'object', properties: { objectiveId: ID('The objective id') }, required: ['objectiveId'], additionalProperties: false }
  },
  {
    name: 'load_descriptor_claims',
    description: 'The claims of synonym and of subset about descriptors, with positive and negative opinions. With formalId, the claims that name it in one of the two positions. For a subset, firstId is the subset and secondId is the whole. The registry does not decide which claims to trust.',
    inputSchema: { type: 'object', properties: { formalId: FORMAL_ID('The id of a formal') }, additionalProperties: false }
  },
  {
    name: 'list_types',
    description: 'The opinion types of the registry in short form: name, descriptor id, R4, tags and prose. Use describe_opinion_types to get the formals.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'compute_type_id',
    description: 'Compute the id of a type from its formal: <Hash.type>:<blake2b-256 of the formal>. R4 of an opinion of the type is the digest alone. Give descriptor (the text of a descriptor file) or formal (the formal alone). known is the name of the registry type that has this id, or null.',
    inputSchema: {
      type: 'object',
      properties: {
        descriptor: { type: 'string', description: 'The text of a descriptor file (tags line, prose, then the line === formal and the formal).' },
        formal: { type: 'string', description: 'The formal alone, as UTF-8 text.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'describe_opinion_types',
    description: 'The opinion types of the registry: name, descriptor id, R4 (the blake2b-256 digest of the formal) and the text of each descriptor, so an agent can read each formal. Also gives the template hash of the reputation contract.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'load_objectives',
    description: 'Load every Objective, one per objective id (the id of its formal). Opinions of many publishers on one objective are grouped and weighed (amount, polarity).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'load_coverages',
    description: 'Load the services that solve an Objective: objective-coverage opinions (one per service, weighed) plus the services of its benchmark results (indirect).',
    inputSchema: {
      type: 'object',
      properties: { objectiveId: ID('The objective id') },
      required: ['objectiveId'],
      additionalProperties: false
    }
  },
  {
    name: 'load_benchmarks',
    description: 'Load the Benchmarks of an Objective. A benchmark id is the id of its content.',
    inputSchema: {
      type: 'object',
      properties: { objectiveId: ID('The objective id') },
      required: ['objectiveId'],
      additionalProperties: false
    }
  },
  {
    name: 'load_results',
    description: 'Load the Results submitted against a Benchmark. A result id is the id of its content.',
    inputSchema: {
      type: 'object',
      properties: { benchmarkId: ID('The benchmark id') },
      required: ['benchmarkId'],
      additionalProperties: false
    }
  },
  {
    name: 'load_benchmark_coverages',
    description: 'Load the services that RUN a Benchmark (benchmark-runner opinions). A service with only a Result is a solution of the objective (see load_coverages), not a runner.',
    inputSchema: {
      type: 'object',
      properties: { benchmarkId: ID('The benchmark id') },
      required: ['benchmarkId'],
      additionalProperties: false
    }
  },
  {
    name: 'load_objective_tree',
    description: 'Load an Objective with its Coverages, Benchmarks (with Results and the services that run each) in a single nested payload. By default it also includes what the objectives it extends have (`inheritedFrom` says which objective owns each entry), and lists `extends` and `extendedBy`.',
    inputSchema: {
      type: 'object',
      properties: {
        objectiveId: ID('The objective id'),
        inherit: { type: 'boolean', description: 'Include the coverages and benchmarks of the objectives it extends (default true). Pass false for only its own.' }
      },
      required: ['objectiveId'],
      additionalProperties: false
    }
  },
  {
    name: 'load_service_data',
    description: 'Load the service-data opinions about a service id. The content is a serialized celaut.Service fragment (protobuf), given as contentHex; in mode id only its digest is on chain.',
    inputSchema: {
      type: 'object',
      properties: { serviceId: SERVICE_ID },
      required: ['serviceId'],
      additionalProperties: false
    }
  },
  {
    name: 'load_service_metadata',
    description: 'Load the service-metadata opinions (name / description / tags, for a person) about a service id.',
    inputSchema: {
      type: 'object',
      properties: { serviceId: SERVICE_ID },
      required: ['serviceId'],
      additionalProperties: false
    }
  },
  {
    name: 'load_network_definitions',
    description: 'Load the network definitions (name, prose, formal), one per network id (the id of the canonical bytes of its formal). With networkId, only that one.',
    inputSchema: {
      type: 'object',
      properties: { networkId: ID('Optional network definition id') },
      additionalProperties: false
    }
  },
  {
    name: 'load_trust_frameworks',
    description: 'Load the dependency-trust-framework assessments of a network definition. A framework whose action names are not the actions of the formal is dropped.',
    inputSchema: {
      type: 'object',
      properties: { networkId: ID('The network definition id') },
      required: ['networkId'],
      additionalProperties: false
    }
  },
  // ── Publish (state-mutating) tools ──────────────────────────────────────
  // They build opinions with create_opinion of sigma-reputation-system (src/lib/registry/opinionTx.mjs).
  // Signing mode: WALLET_SEED set -> signed and submitted here; not set -> the unsigned
  // tx is returned, then give it back signed to submit_signed_transaction. See publish.mjs.
  {
    name: 'create_objective',
    description: 'Publish an Objective. R5 = the 32 bytes of the digest of the formal (the formal is required); the content is the canonical JSON (RFC 8785) {domain, extends, formal, name, prose, source, tags}. A content of more than 2048 bytes goes in mode id.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        name: { type: 'string', description: 'Objective name.' },
        prose: { type: 'string', description: 'Description for a person (CommonMark).' },
        formal: { type: 'string', description: 'The formal of the objective. Not empty: the objective id is its id.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags.' },
        domain: { type: 'string', description: 'Optional domain.' },
        extends: { type: 'array', items: { type: 'string' }, description: 'Optional objective ids that this objective extends.' },
        source: ID('Optional id of a file with more material')
      },
      required: ['mainBoxId', 'name', 'prose', 'formal'],
      additionalProperties: false
    }
  },
  {
    name: 'create_coverage',
    description: 'Publish that a service solves an Objective (objective-coverage), or, with benchmarkId, that it RUNS that Benchmark (benchmark-runner). The content is the bytes Hash.type then Hash.value of the service.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        objectiveId: ID('The objective id (for objective-coverage)'),
        benchmarkId: ID('Optional benchmark id: the opinion is then a benchmark-runner'),
        serviceId: SERVICE_ID
      },
      required: ['mainBoxId', 'serviceId'],
      additionalProperties: false
    }
  },
  {
    name: 'create_benchmark',
    description: 'Publish a Benchmark of an Objective, always in mode id. R5 = the 32 bytes of the objective id; the benchmark id is the id of the content. The result has contentHex: make it available by its digest (for example a file-source).',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        objectiveId: ID('The objective id'),
        name: { type: 'string', description: 'Benchmark name.' },
        description: { type: 'string', description: 'Benchmark description (CommonMark).' },
        caseDescriptors: { type: 'array', description: 'Ordered case descriptors: [{ name, description, unit }]. The unit is required.', items: { type: 'object' } },
        performanceMetrics: { type: 'array', description: 'Ordered metrics: [{ name, description, unit, higherIsBetter }]. The unit is required.', items: { type: 'object' } },
        source: ID('Optional id of a file with more data')
      },
      required: ['mainBoxId', 'objectiveId', 'name'],
      additionalProperties: false
    }
  },
  {
    name: 'create_result',
    description: 'Publish a Result: the measurements of a service on a Benchmark, always in mode id. R5 = the 32 bytes of the benchmark id. Each value is an integer in the unit of its case descriptor or metric.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        benchmarkId: ID('The benchmark id'),
        serviceId: SERVICE_ID,
        data: {
          type: 'array',
          description: 'Per-case data: [{ caseMeta: integer[], metricsValues: integer[] }], in the order of the benchmark.',
          items: {
            type: 'object',
            properties: {
              caseMeta: { type: 'array', items: { type: 'integer' } },
              metricsValues: { type: 'array', items: { type: 'integer' } }
            }
          }
        },
        notes: { type: 'string', description: 'Optional notes (CommonMark).' },
        timestamp: { type: 'number', description: 'Optional unix seconds (integer).' },
        source: ID('Optional id of a file with more data')
      },
      required: ['mainBoxId', 'benchmarkId', 'serviceId', 'data'],
      additionalProperties: false
    }
  },
  {
    name: 'create_network_definition',
    description: 'Publish a network definition {formal, name, prose}. R5 = the 32 bytes of the digest of the canonical bytes of the formal, an object {actions, peer_discovery, protocol}.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        name: { type: 'string', description: 'A short name of the network, for a person.' },
        prose: { type: 'string', description: 'Text for a person (CommonMark).' },
        formal: NETWORK_FORMAL
      },
      required: ['mainBoxId', 'name', 'prose', 'formal'],
      additionalProperties: false
    }
  },
  {
    name: 'create_trust_framework',
    description: 'Publish a dependency-trust-framework assessment of a network definition. One item per action of the formal: trust 1..3, access 1..2.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        networkId: ID('The network definition id'),
        networkFormal: { ...NETWORK_FORMAL, description: 'Optional: the formal of the network, to check that the names are its actions.' },
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, trust: { type: 'number' }, access: { type: 'number' } },
            required: ['name', 'trust', 'access']
          }
        }
      },
      required: ['mainBoxId', 'networkId', 'actions'],
      additionalProperties: false
    }
  },
  {
    name: 'create_service_data',
    description: 'Publish service-data for a service id: contentHex is the bytes of a serialized celaut.Service fragment (schema, and optionally api, network, container architecture/init/resources/devices).',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        serviceId: SERVICE_ID,
        contentHex: { type: 'string', description: 'The serialized celaut.Service fragment, in base 16.' }
      },
      required: ['mainBoxId', 'serviceId', 'contentHex'],
      additionalProperties: false
    }
  },
  {
    name: 'create_service_metadata',
    description: 'Publish service-metadata for a service id: {name, description, tags}, for a person.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        serviceId: SERVICE_ID,
        content: {
          type: 'object',
          properties: { name: { type: 'string' }, description: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }
        }
      },
      required: ['mainBoxId', 'serviceId', 'content'],
      additionalProperties: false
    }
  },
  {
    name: 'create_descriptor_synonym',
    description: 'Publish a descriptor-synonym opinion: two formal ids have one meaning (positive false: they do not). R5 = the two ids sorted, with one comma.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        ids: { type: 'array', items: FORMAL_ID('A formal id'), minItems: 2, maxItems: 2, description: 'The two formal ids, in any order. Same hash type.' },
        derivation: {
          type: 'object',
          description: 'Optional proof that a reader can check: the formal of `from` with each old id replaced by its new id is the formal of the other id.',
          properties: {
            from: FORMAL_ID('One of the two ids'),
            pairs: {
              type: 'array',
              items: {
                type: 'object',
                properties: { old: FORMAL_ID('The old id'), new: FORMAL_ID('The new id') },
                required: ['old', 'new'],
                additionalProperties: false
              }
            }
          },
          required: ['from', 'pairs'],
          additionalProperties: false
        }
      },
      required: ['mainBoxId', 'ids'],
      additionalProperties: false
    }
  },
  {
    name: 'create_descriptor_subset',
    description: 'Publish a descriptor-subset opinion: the formal subsetId is a subset of the formal wholeId (positive false: it is not). The order matters.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        subsetId: FORMAL_ID('The id of the smaller formal'),
        wholeId: FORMAL_ID('The id of the full formal')
      },
      required: ['mainBoxId', 'subsetId', 'wholeId'],
      additionalProperties: false
    }
  },
  {
    name: 'create_objective_artifact',
    description: 'Publish an objective-artifact opinion: an image belongs to an objective (positive false: it does not). The content names the file by its blake2b-256 id; publish a file-source of the file so that readers can get it.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        objectiveId: ID('The objective id'),
        fileId: ID('The blake2b-256 id of the image file'),
        title: { type: 'string', description: 'A short name of the image.' },
        description: { type: 'string', description: 'Plain text. Can be empty.' },
        role: { type: 'string', enum: [...ARTIFACT_ROLES] },
        mediaType: { type: 'string', enum: [...ARTIFACT_MEDIA_TYPES] }
      },
      required: ['mainBoxId', 'objectiveId', 'fileId', 'title', 'role', 'mediaType'],
      additionalProperties: false
    }
  },
  {
    name: 'create_opinion',
    description: 'Publish a generic opinion of a registry type, for example a dispute: positive false (the default here) with the same object and content as the opinion that it disputes. object and content are UTF-8 text, or base 16 with hex: true (the bytes of a Service id are Hash.type then Hash.value).',
    inputSchema: {
      type: 'object',
      properties: {
        ...PUBLISH_COMMON,
        type: { type: 'string', enum: Object.keys(OPINION_TYPES) },
        object: { type: 'string', description: 'The object (R5).' },
        content: { type: 'string', description: 'The content.' },
        hex: { type: 'boolean', description: 'object and content are base 16 (default false: UTF-8 text).' }
      },
      required: ['mainBoxId', 'type', 'object', 'content'],
      additionalProperties: false
    }
  },
  {
    name: 'submit_signed_transaction',
    description: 'External signing, step 2: broadcast a transaction that was returned unsigned by a create_* tool and then signed outside (e.g. `nodo sign ...`). Posts it to the Ergo node (CELAUT_NODE_URI).',
    inputSchema: {
      type: 'object',
      properties: {
        signedTransaction: { description: 'The signed transaction (JSON object, or JSON string) with a spendingProof on every input.' }
      },
      required: ['signedTransaction'],
      additionalProperties: false
    }
  }
];

const publish = async () => import('./publish.mjs');

const HANDLERS = {
  list_types: async () => listTypes(),
  compute_type_id: async (args) => computeTypeId(args),
  describe_opinion_types: async () => ({
    reputationProtocolId: REPUTATION_PROTOCOL_ID,
    ergoTreeTemplateHash: REPUTATION_TREE_HASH,
    types: describeOpinionTypes()
  }),
  load_objectives: async () => loadObjectives(),
  load_coverages: async ({ objectiveId }) => loadCoverages(objectiveId),
  load_benchmarks: async ({ objectiveId }) => loadBenchmarks(objectiveId),
  load_results: async ({ benchmarkId }) => loadResults(benchmarkId),
  load_benchmark_coverages: async ({ benchmarkId }) => loadBenchmarkCoverages(benchmarkId),
  load_objective_tree: async ({ objectiveId, inherit }) =>
    loadObjectiveTree(objectiveId, undefined, { inherit: inherit !== false }),
  load_service_data: async ({ serviceId }) => loadServiceData(serviceId),
  load_service_metadata: async ({ serviceId }) => loadServiceMetadata(serviceId),
  load_network_definitions: async ({ networkId } = {}) =>
    networkId ? [await loadNetworkDefinition(networkId)].filter(Boolean) : loadNetworkDefinitions(),
  load_objective_artifacts: async ({ objectiveId }) => loadObjectiveArtifacts(objectiveId),
  load_descriptor_claims: async ({ formalId } = {}) => loadDescriptorClaims(formalId),
  load_trust_frameworks: async ({ networkId }) =>
    loadTrustFrameworks(networkId, undefined, { definition: await loadNetworkDefinition(networkId) }),
  // Publish handlers lazy-import the publish surface so the read-only tools keep
  // working even if the sigma-reputation-system/node dependency is unavailable.
  create_objective: async (args) => (await publish()).createObjective(args),
  create_coverage: async (args) => (await publish()).createCoverage(args),
  create_benchmark: async (args) => (await publish()).createBenchmark(args),
  create_result: async (args) => (await publish()).createResult(args),
  create_network_definition: async (args) => (await publish()).createNetworkDefinition(args),
  create_trust_framework: async (args) => (await publish()).createTrustFramework(args),
  create_service_data: async (args) => (await publish()).createServiceData(args),
  create_service_metadata: async (args) => (await publish()).createServiceMetadata(args),
  create_descriptor_synonym: async (args) => (await publish()).createDescriptorSynonym(args),
  create_descriptor_subset: async (args) => (await publish()).createDescriptorSubset(args),
  create_objective_artifact: async (args) => (await publish()).createObjectiveArtifact(args),
  create_opinion: async (args) => (await publish()).createOpinion(args),
  submit_signed_transaction: async (args) => (await publish()).submitSignedTransaction(args)
};

// ── Server bootstrap ───────────────────────────────────────────────────────

const server = new Server(
  { name: 'celaut-registry', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  const handler = HANDLERS[name];
  if (!handler) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Unknown tool: ${name}` }]
    };
  }
  try {
    const data = await handler(args);
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }]
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Error in ${name}: ${err?.message || String(err)}` }]
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
// Keep the process alive; stdio transport handles lifecycle.
