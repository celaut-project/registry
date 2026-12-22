# Celaut Registry MCP server

A [Model Context Protocol](https://modelcontextprotocol.io) server that exposes
the Celaut Registry on-chain registry as MCP tools. The `load_*` tools are
read-only. The `create_*` tools publish on chain (see "Publishing on chain"
below), so wire them to a client you trust.

## Run

```bash
npm install
npm run mcp
```

The server speaks MCP over stdio. Point any MCP-aware client at
`node mcp/server.mjs` from the repo root.

Optional env: `CELAUT_EXPLORER_API` (defaults to `https://api.ergoplatform.com`).

## Connect a client

Running the server is not enough — an MCP client has to be told where to find
it. Use the absolute path to `mcp/server.mjs` in this repo.

**Claude Code / Claude Desktop (one-liner):**

```bash
claude mcp add celaut-registry -- node /path/to/registry/mcp/server.mjs
```

**Generic `mcpServers` config block** (Claude Desktop `claude_desktop_config.json`,
or any client that reads this shape):

```json
{
  "mcpServers": {
    "celaut-registry": {
      "command": "node",
      "args": ["/path/to/registry/mcp/server.mjs"],
      "env": {
        "CELAUT_EXPLORER_API": "https://api.ergoplatform.com"
      }
    }
  }
}
```

Replace `/path/to/registry` with the absolute path to your clone. The `env` block
is optional (the default explorer API is used when it is omitted). Run
`npm install` in the repo first so `node` can resolve the server's dependencies.

## Discovery flow — start with `load_objectives`

The registry reads the layout of the new reputation proof contract: R4 is the
blake2b-256 digest of the formal of each opinion type (`descriptors/opinion_types/`),
and every reference is an id `<type>:<digest>`, not a box id. Call
`list_types` to get each type with its id and R4, and `describe_opinion_types` to get the
descriptor text of each type. Call `compute_type_id` to get the id of a formal that you
write.

Most tools require an `objectiveId` or `benchmarkId`, and **only `load_objectives`
(and `list_types`, `describe_opinion_types`, `load_network_definitions`, `load_descriptor_claims`) need no arguments**. So every
session starts by listing objectives and picking an objective id from the results:

```
load_objectives                         (no args)  → [ { id, name, ... }, ... ]
   │  pick an id
   ▼
load_objective_tree { objectiveId }      → objective + coverages + benchmarks + results
```

Worked example (`H` is the blake2b-256 hash type `0e5751c0…e3a8`):

```jsonc
// 1. List objectives — one per objective id (the id of its formal).
load_objectives()
// → [
//     { "id": "H:3f1c9a…e7", "boxId": "…", "name": "Optimal XAU/BTC Performance",
//       "tags": ["trading", "gold"], "extends": [], "weight": 12, "opinions": [ … ] },
//     { "id": "H:8b204d…aa", "name": "Sat-sorter", "tags": ["utxo"] }
//   ]

// 2. Take an id from step 1 and load the full tree in one call.
load_objective_tree({ "objectiveId": "H:3f1c9a…e7" })
// → {
//     "objective":  { "id": "H:3f1c9a…e7", "name": "Optimal XAU/BTC Performance", ... },
//     "coverages":  [ { "serviceId": "H:9a77…", "weight": 3 } ],
//     "benchmarks": [ { "id": "H:bench01…", "name": "12-month backtest",
//                       "results": [ { "id": "H:res01…", "serviceId": "H:9a77…" } ] } ]
//   }
```

If you need finer-grained access, the same `objectiveId` feeds `load_coverages`
and `load_benchmarks`, and a `benchmarkId` from `load_benchmarks` feeds
`load_results`. `load_objective_tree` is just the convenience call that bundles all
of them.

## Architecture — one data layer, no duplication

`mcp/server.mjs` is a **thin wrapper**. It contains only the MCP tool registry
and handlers; it implements no chain logic of its own. Every `load_*` function,
the opinion types (R4), the Explorer box search, the box parser and the content
parsers live once in the shared, framework-agnostic core:

```
descriptors/opinion_types/*.descriptor   ← the opinion types of the registry (kept here)
  └─ scripts/opinion-types.mjs → src/lib/registry/opinionTypes.generated.mjs (name → id, R4)
src/lib/registry/core.mjs   ← single source of truth (plain ESM, no Svelte/Vite)
├─ imported by  src/lib/api.ts      (the web app)
├─ imported by  mcp/server.mjs      (the MCP server maps load_* → tools)
└─ imported by  mcp/publish.mjs     (build*Opinion; the tx comes from src/lib/registry/opinionTx.mjs)
```

Because the core is dependency-free ESM (only `@fleet-sdk/serializer`,
`@fleet-sdk/crypto` + global `fetch`), it runs unchanged under both Vite and bare Node. The server therefore
**cannot drift** from the app: the load functions and ids are literally the same
module, not a hand-copied mirror.

> Note: no box of the new contract exists yet, so these queries return empty
> arrays on mainnet. The search key (`ergoTreeTemplateHash`
> `8fdacbc1…c44d`, the template of the pinned ErgoTree) and the R4/R5 filters must be
> checked against the explorer when the first box exists. Boxes of the old contract
> (Type NFT in R4, Boolean R6) are not read. In mode id (R6.content_digest = true) the MCP server
> has no content resolver, so such content is unknown (the web app resolves it
> through source-application FILE_SOURCE boxes).

## Tools

### `load_objectives`

List every registered Objective (problem marker).

- **Args:** none.
- **Returns:** array of
  `{ id, boxId, profileId, name, prose, formal, tags[], domain, extends[], source?, mode, weight, opinions[] }`.
  `id` is the id of the formal; `boxId` is only the box of the heaviest positive
  opinion; `weight` is the net amount (negative opinions subtract).

### `load_coverages`

Coverages for one Objective — the services that address it. Includes both **direct**
coverages (objective-coverage opinions about the objective id, grouped by service and
weighed) and services that **indirectly** cover it by being the `service` of a positive
Result under one of the objective's Benchmarks (`indirect: true`). Direct coverages win.

- **Args:** `{ objectiveId: string }`.
- **Returns:** array of `{ boxId, profileId, serviceId, weight, opinions?, indirect? }`.

### `load_benchmarks`

Benchmarks defined under one Objective (the "how to measure" specs).

- **Args:** `{ objectiveId: string }`.
- **Returns:** array of
  `{ id, boxId, profileId, objectiveId, name, description, caseDescriptors[], performanceMetrics[], source?, mode, weight, opinions[] }`
  (`id` is the id of the content)
  where `caseDescriptors[i] = { name, description }` and
  `performanceMetrics[i] = { name, description, higherIsBetter }`.

### `load_results`

Results submitted against one Benchmark.

- **Args:** `{ benchmarkId: string }` (a benchmark id).
- **Returns:** array of
  `{ id, boxId, profileId, benchmarkId, serviceId, data[], notes, timestamp, source?, mode, weight, opinions[] }`
  where each `data[i] = { caseMeta: number[], metricsValues: number[] }` and
  indexes line up positionally with the parent Benchmark's `caseDescriptors`
  and `performanceMetrics`.

### `load_benchmark_coverages`

The services that **run** a Benchmark: opinions of the type benchmark-runner (a type
of its own, apart from objective-coverage). A service with a Result in the benchmark is
a *solution* of the objective (it is in `load_coverages`), and it is deliberately not
derived here.

- **Args:** `{ benchmarkId: string }` (a benchmark id).
- **Returns:** array of `{ boxId, profileId, serviceId, benchmarkId, weight, opinions }`.

### `load_service_data`, `load_service_metadata`

- **Args:** `{ serviceId: string }`, a service id `<type>:<digest>` with its hash type.
- service-data returns `{ boxId, profileId, serviceId, mode, contentDigest, contentHex?, positive, amount }`:
  the content is a serialized `celaut.Service` fragment (protobuf), not decoded here.
- service-metadata returns `{ …, content: { name, description, tags } }`.

### `load_network_definitions`, `load_trust_frameworks`

- `load_network_definitions { networkId? }`: one per network id (the id of the canonical bytes of its formal).
- `load_trust_frameworks { networkId }`: the assessments of a network definition; a
  framework whose action names are not the actions of the formal is dropped.

### `load_objective_artifacts`

- **Args:** `{ objectiveId: string }`.
- **Returns:** array of `{ id, objectiveId, title, description, role, mediaType, fileId, positiveAmount, negativeAmount, opinions }`,
  one item per content. Items with only negative opinions are in the list.
- It gives the id of each image file, not its bytes.

### `load_descriptor_claims`

- **Args:** `{ formalId?: string }`, the id of a formal (64 hex, a colon, 64 hex). With no id, all claims.
- **Returns:** array of `{ type, firstId, secondId, weight, positiveAmount, negativeAmount, opinions }`,
  one item per type and pair. It holds the claims that name `formalId` in one of the two positions.
  For a subset, `firstId` is the subset and `secondId` is the whole.
- Each opinion has `{ boxId, profileId, amount, positive, locked, mode, contentDigest, contentHex?, derivation? }`.
  `derivation` (`{ from, pairs: [{ old, new }] }`) is there when the content of a synonym has the form of
  a derivation. The registry does not check it against the formals.
- A claim with only negative opinions is in the list. The reader decides which claims it accepts.

### `list_types`

No args. Returns the twelve types of the registry in short form:
`[{ name, id, r4, file, tags, prose }]`. `id` is `<Hash.type>:<digest>` of the formal of
the type. R4 of an opinion of the type is the digest alone.

### `describe_opinion_types`

No args. Returns `{ reputationProtocolId, ergoTreeTemplateHash, types: [{ name, id, r4, file, descriptor }] }`.
`descriptor` is the text of the descriptor file, with the formal.

### `compute_type_id`

`{ descriptor }` or `{ formal }` (one of them). `descriptor` is the text of a descriptor file
(the line `tags:`, the prose, the line `=== formal`, the formal). `formal` is the formal alone.
Returns `{ id, r4, bytes, known }`: the id of the formal, the digest alone, the size of the
formal in bytes, and the name of the registry type that has this id (or `null`). The tool
does not use the network.

### `load_objective_tree`

Convenience tool — returns an Objective plus its Coverages, Benchmarks, the Results under each
Benchmark and the services that run it, in a single nested payload.

- **Args:** `{ objectiveId: string, inherit?: boolean }`. `inherit` is `true` by default.
- **Returns:** `{ objective, coverages[], benchmarks: (Benchmark & { results: Result[], coverages: Coverage[] })[], extends[], extendedBy[] }`.

#### Extended objectives

An objective lists the ids of the objectives it extends in `extends` (in its content). The one that extends is the
*parent* (the web app shows it, and nests the extended one under it), and it **inherits the
coverages and benchmarks** of the objectives that it extends, through any depth. So a general
objective extends the specific ones, and the services of the specific ones are services of the
general one:

```
"Celaut Service Packing"  ──extends──▶  "…from a Dockerfile"   (services, benchmarks)
```

With `inherit` (the default), `load_objective_tree` includes those coverages and benchmarks.
Each inherited entry has `inheritedFrom`, the id of the objective that owns it; an own entry
has none. A service is listed once (the own coverage first, then the nearest). `extends`
lists the objectives reached (`{ id, name }`, nearest first) and `extendedBy` the objectives
that extend this one directly. A cycle is cut where it closes. `inherit: false` gives only
what the objective itself has. `load_coverages`, `load_benchmarks` and `load_results` never
inherit: they are one objective's own opinions.

The inheritance is one function (`applyObjectiveInheritance` in `src/lib/registry/core.mjs`),
which the web app uses too.

## Publishing on chain

The `create_*` tools publish one opinion of the new reputation proof layout:

- R4 = the digest of the formal of the type (no Type NFT, no data input);
- R5 = the object as bytes (32 or 64 bytes of a digest, or `Hash.type` then `Hash.value` of an id);
- R6 = `(locked, (object_digest, content_digest))`; R8 = `positive`;
- R9 = the content, as canonical JSON (RFC 8785), or its blake2b-256 digest in mode id.
  The mode is selected by size (id when the content has more than 2048 bytes), or by the
  `mode` argument. A benchmark and a result are always in mode id. In mode id the result has
  `published.contentHex`: put those bytes at a link and publish a file-source of them
  with source-application; the tool does not upload them. Numbers in a result are safe
  integers, in the `unit` of the benchmark.

`mainBoxId` is the box id of the **reserve box** of your proof in the new contract
(R5 = its proof token id, R6 = (locked, (object_digest, content_digest))). A profile of the old contract cannot pay: its
tokens stay in the old ErgoTree.

| Tool | Main arguments |
| --- | --- |
| `create_objective` | `name`, `prose`, `formal` (required: the objective id is its id), `tags?`, `domain?`, `extends?` (objective ids), `source?` |
| `create_coverage` | `serviceId`, and `objectiveId` (objective-coverage) or `benchmarkId` (benchmark-runner: the service RUNS that benchmark) |
| `create_benchmark` | `objectiveId`, `name`, `description?`, `caseDescriptors?` (each with `unit`), `performanceMetrics?` (each with `unit`), `source?` |
| `create_result` | `benchmarkId`, `serviceId`, `data` (`[{ caseMeta, metricsValues }]`), `notes?`, `timestamp?`, `source?` |
| `create_network_definition` | `name`, `prose`, `formal` (`{ actions, peer_discovery, protocol }`) |
| `create_trust_framework` | `networkId`, `actions` (`[{ name, trust, access }]`), `networkFormal?` |
| `create_service_data` | `serviceId`, `contentHex` (a serialized `celaut.Service` fragment) |
| `create_service_metadata` | `serviceId`, `content` (`{ name, description, tags }`) |
| `create_objective_artifact` | `objectiveId`, `fileId`, `title`, `description?`, `role` (`cover`, `logo`, `gallery`), `mediaType` |
| `create_descriptor_synonym` | `ids` (two formal ids, in any order), `derivation?` (`{ from, pairs: [{ old, new }] }`) |
| `create_descriptor_subset` | `subsetId`, `wholeId` |
| `create_opinion` | `type`, `object`, `content`, `hex?` — a generic opinion; `positive` is `false` by default (a dispute with the same object and content) |
| `submit_signed_transaction` | `signedTransaction` (external signing, step 2) |

All of them accept `tokenAmount?` (default 1; the weight), `positive?`, `locked?`
(default true), `mode?` and `address?` (external signing). Service ids are
`<type>:<digest>` with the hash type; a benchmark runner needs a blake2b-256 service id.

### Two ways to sign

The mode comes from the environment of the server.

1. **Internal signature.** Set `WALLET_SEED` to the BIP-39 seed phrase of the
   user's wallet. The tool builds the transaction with Fleet SDK, signs it with
   that wallet and submits it to the Ergo node. The result is
   `{ mode: "internal", submitted: true, txId }`. Optional env:
   `WALLET_SEED_PASSWORD` (BIP-39 passphrase), `WALLET_ADDRESS_INDEX` (default
   `0`), `CELAUT_NODE_URI` (default `http://localhost:9053`).
2. **External signature.** `WALLET_SEED` is not set. The tool builds the same
   transaction but does not sign it, and returns it:
   `{ mode: "external", submitted: false, unsignedTransaction }`
   (an unsigned EIP-12 transaction, `UnsignedSigner.finalize` in `sigma-reputation-system/node` returns Fleet SDK `builtTx.toEIP12Object()`). The
   address that funds it is the `address` argument, or `WALLET_ADDRESS`. Sign
   it outside the server. An agent that has the Celaut Nodo can use
   `nodo sign ...`; Nautilus, ErgoPay or any other Ergo signer also work. Then
   call `submit_signed_transaction { signedTransaction }`. That tool needs no
   key: it checks that each input has a `spendingProof` and posts the
   transaction to `CELAUT_NODE_URI`.

```jsonc
// External signing
create_result({ "mainBoxId": "…", "address": "9hY1…", "benchmarkId": "…", "serviceId": "…", "data": [...] })
// → { "mode": "external", "submitted": false, "unsignedTransaction": { … } }
//   (sign outside, for example: nodo sign ...)
submit_signed_transaction({ "signedTransaction": { … } })
// → { "submitted": true, "txId": "…" }
```

`create_objective` refuses an empty formal, and every tool refuses an id or a service
id that is not `<type>:<digest>`; nothing is published then.

### No repeated code

`mcp/publish.mjs` only connects things that already exist:

- What goes on chain (R4, R5, R6, R9) is built by the `build*Opinion` functions in
  `src/lib/registry/core.mjs`. The web app (`src/lib/ergoProvider.ts`) uses the same
  functions.
- The transaction is built by `create_opinion_with_signer` of `sigma-reputation-system/node`,
  through `src/lib/registry/opinionTx.mjs`, also used by the web app. The signers
  (`SeedSigner`, `UnsignedSigner`) come from the same entry. For a content that is
  bytes, `opinionTx.mjs` uses a local builder of the same transaction (the library
  takes only text or JSON).
- The MCP server cannot load `source-application` (its entry imports Svelte). A content
  in mode id (a benchmark, a result, a large objective) is returned as `contentHex`:
  the publisher puts the bytes at a link and publishes a file-source of them.

### Tests

`npx vitest run mcp src/lib/registry` runs these files. Nothing is signed with a
real key and nothing is broadcast.

- `mcp/types.test.mjs`: `list_types` gives the twelve types, and `compute_type_id` gives the id
  of each descriptor file and of its formal alone.
- `mcp/publish.test.mjs`: mocked `fetch` and mocked `publishOpinionWithSigner`,
  public BIP-39 test seed. It checks signer selection, the reserve box checks, the
  R4/R5/R9 of each upload, the dispute action and `submit_signed_transaction`.
- `mcp/publish.unsigned.test.mjs`: the real Fleet adapter with the real
  `UnsignedSigner`; only `fetch` (explorer) is mocked. It proves that a real
  unsigned EIP-12 transaction comes out (inputs without `spendingProof`, R4 = the
  digest of the formal, R5 = the exact object, R6 = the pair, no data input), that a
  large result goes in mode id, and that a result is in mode id.
- `src/lib/registry/opinionTx.mockchain.test.mjs`: `@fleet-sdk/mock-chain` runs the
  transactions against the pinned ErgoTree of the new contract (owner accepted,
  another party refused).

Limit: the internal path (`SeedSigner` signing and posting to a node) is not run end
to end, because that needs a node to accept the transaction.

## Inheritance of MCPs from the libraries (forum-application, source-application)

`TODO.md` asks that `sigma-reputation-system`, `forum-application` and
`source-application` get publish actions in their own MCPs, and that apps like
this registry inherit them. Those repositories are not in this workspace. This
is what is visible from the installed packages (`node_modules`, `package.json`):

- `sigma-reputation-system` exports a Node entry, `sigma-reputation-system/node`, with the
  `Signer` abstraction (`SeedSigner`, `UnsignedSigner`), `create_opinion_with_signer`
  and `create_proof_with_signer`. This registry uses it. Its `package.json` has
  the script `"mcp": "node mcp/server.mjs"` and `@modelcontextprotocol/sdk`.
- `forum-application` has the same `"mcp"` script and MCP SDK. `source-application`
  has no `"mcp"` script yet.
- All three set `"files": ["dist", ...]`. The `mcp/` folder is NOT published in
  the package, and the default export is the Svelte entry (not importable from
  plain Node). So an app cannot inherit an MCP today by installing the package.
- Only `sigma-reputation-system` has a Node-safe entry. `forum-application` and
  `source-application` export only `./dist/index.js` (Svelte).

Proposed approach (not implemented here, because the code is in other repos):

1. Each library exports, from a Node-safe subpath such as `<lib>/mcp`, a
   declarative list `{ tools, handlers }` (no server, no stdio). The library does
   not start a server and does not choose a signer. Its publish handlers call the
   library's own `build*Opinion` and `create_opinion_with_signer`.
2. The library ships `dist/mcp` in `files`, and its own `mcp/server.mjs` is only
   a wrapper that serves that list. Then the library works alone as an MCP.
3. An app (this registry) imports those lists in `mcp/server.mjs` and concatenates
   them with its own: `TOOLS = [...appTools, ...forumTools, ...sourceTools]` and
   the same for `HANDLERS`. The app adds nothing to those tools: it inherits them.
   A name prefix per library (`forum_*`, `source_*`) avoids collisions.
4. The signing mode is the same for all: `WALLET_SEED` (internal) or the unsigned
   transaction plus `submit_signed_transaction` (external). The signer
   functions should live once, in `sigma-reputation-system/node`, and the other
   libraries and apps should reuse them. `submit_signed_transaction` should be
   defined once in `sigma-reputation-system` and inherited too.
5. When the libraries ship this, remove from this registry anything that
   duplicates it, and add the inherited lists to `server.mjs`.

