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

> Note: the Objective Type NFT id is a placeholder until it is minted, so until then `load_objectives` returns an empty list (and `load_objective_tree` returns `objective: null`). Set the id in `src/lib/registry/core.mjs` (`OBJECTIVE_TYPE_ID`).

Four of the five tools require an `objectiveBoxId` or `benchmarkId`, and **only
`load_objectives` takes no arguments**. There is no other entry point, so every
session starts by listing objectives and picking a box id from the results:

```
load_objectives                         (no args)  → [ { boxId, name, ... }, ... ]
   │  pick a boxId
   ▼
load_objective_tree { objectiveBoxId }      → objective + coverages + benchmarks + results
```

Worked example:

```jsonc
// 1. List objectives — the only argument-free tool.
load_objectives()
// → [
//     { "boxId": "3f1c9a...e7", "name": "Optimal XAU/BTC Performance",
//       "tags": ["trading", "gold"], "extendedObjectiveBoxIds": [] },
//     { "boxId": "8b204d...aa", "name": "Sat-sorter", "tags": ["utxo"] }
//   ]

// 2. Take a boxId from step 1 and load the full tree in one call.
load_objective_tree({ "objectiveBoxId": "3f1c9a...e7" })
// → {
//     "objective":      { "boxId": "3f1c9a...e7", "name": "Optimal XAU/BTC Performance", ... },
//     "coverages":  [ { "boxId": "c0ffee...", "serviceId": "9a77..." } ],
//     "benchmarks": [ { "id": "bench01...", "name": "12-month backtest",
//                       "results": [ { "id": "res01...", "serviceId": "9a77..." } ] } ]
//   }
```

If you need finer-grained access, the same `objectiveBoxId` feeds `load_coverages`
and `load_benchmarks`, and a `benchmarkId` from `load_benchmarks` feeds
`load_results`. `load_objective_tree` is just the convenience call that bundles all
of them.

## Architecture — one data layer, no duplication

`mcp/server.mjs` is a **thin wrapper**. It contains only the MCP tool registry
and handlers; it implements no chain logic of its own. Every `load_*` function,
the Type NFT ids, the Explorer box search, and the R9 parsers live once in the
shared, framework-agnostic core:

```
src/lib/registry/core.mjs   ← single source of truth (plain ESM, no Svelte/Vite)
├─ imported by  src/lib/api.ts      (the web app re-exports the Type NFT ids)
└─ imported by  mcp/server.mjs      (the MCP server maps load_* → tools)
```

Because the core is dependency-free ESM (only `@fleet-sdk/serializer` + global
`fetch`), it runs unchanged under both Vite and bare Node. The server therefore
**cannot drift** from the app: the load functions and ids are literally the same
module, not a hand-copied mirror.

> Note: the Type NFT ids are placeholders until real Type NFTs are minted, so
> these queries return empty arrays — the same behaviour as the web app's live
> mode. The web app's *transport* differs (it uses `reputation-system`'s
> `searchBoxes` in the browser); the core inlines the equivalent register search
> so it works under Node. Everything else — ids, parsing, `load_*` shapes — is
> shared.

## Tools

### `load_objectives`

List every registered Objective (problem marker).

- **Args:** none.
- **Returns:** array of
  `{ boxId, profileId, name, prose, formal, tags[], domain, extendedObjectiveBoxIds[], sourceHash? }`.

### `load_coverages`

Coverages for one Objective — the services that address it. Includes both **direct**
coverages (Coverage boxes pointing at the objective) and services that **indirectly**
cover it by appearing as the `service_id` of a Result under one of the objective's
Benchmarks. The list is deduped by `serviceId` (direct coverages win).

- **Args:** `{ objectiveBoxId: string }` (hex box id).
- **Returns:** array of `{ boxId, profileId, serviceId? }`.

### `load_benchmarks`

Benchmarks defined under one Objective (the "how to measure" specs).

- **Args:** `{ objectiveBoxId: string }` (hex box id).
- **Returns:** array of
  `{ id, profileId, objectiveBoxId, name, description, caseDescriptors[], performanceMetrics[], sourceHash? }`
  where `caseDescriptors[i] = { name, description }` and
  `performanceMetrics[i] = { name, description, higherIsBetter }`.

### `load_results`

Results submitted against one Benchmark.

- **Args:** `{ benchmarkId: string }` (hex Benchmark box id).
- **Returns:** array of
  `{ id, profileId, benchmarkId, serviceId, data[], notes, timestamp, sourceHash? }`
  where each `data[i] = { caseMeta: number[], metricsValues: number[] }` and
  indexes line up positionally with the parent Benchmark's `caseDescriptors`
  and `performanceMetrics`.

### `load_benchmark_coverages`

Coverages that target a Benchmark: the services that **run** it. A service with a
Result in the benchmark is a *solution* of the objective (it is in `load_coverages`), and it
is deliberately not derived here.

- **Args:** `{ benchmarkId: string }` (hex Benchmark box id).
- **Returns:** array of `{ boxId, profileId, serviceId?, benchmarkId }`.

### `load_objective_tree`

Convenience tool — returns an Objective plus its Coverages, Benchmarks, the Results under each
Benchmark and the services that run it, in a single nested payload.

- **Args:** `{ objectiveBoxId: string, inherit?: boolean }`. `inherit` is `true` by default.
- **Returns:** `{ objective, coverages[], benchmarks: (Benchmark & { results: Result[], coverages: Coverage[] })[], extends[], extendedBy[] }`.

#### Extended objectives

An objective lists the objectives it extends in `extended_objective_boxes`. The one that extends is the
*parent* (the web app shows it, and nests the extended one under it), and it **inherits the
coverages and benchmarks** of the objectives that it extends, through any depth. So a general
objective extends the specific ones, and the services of the specific ones are services of the
general one:

```
"Celaut Service Packing"  ──extends──▶  "…from a Dockerfile"   (services, benchmarks)
```

With `inherit` (the default), `load_objective_tree` includes those coverages and benchmarks.
Each inherited entry has `inheritedFrom`, the box id of the objective that owns it; an own entry
has none. A service is listed once (the own coverage first, then the nearest). `extends`
lists the objectives reached (`{ boxId, name }`, nearest first) and `extendedBy` the objectives
that extend this one directly. A cycle is cut where it closes. `inherit: false` gives only
what the objective itself has. `load_coverages`, `load_benchmarks` and `load_results` never
inherit: they are one objective's own boxes.

The inheritance is one function (`applyObjectiveInheritance` in `src/lib/registry/core.mjs`),
which the web app uses too.

## Publishing on chain

The `create_objective`, `create_coverage`, `create_benchmark` and `create_result`
tools publish a reputation opinion (`create_service_data` and
`create_service_metadata` do the same for service info). They need `mainBoxId`:
the hex box id of the reputation profile box that pays the opinion.

| Tool | Main arguments |
| --- | --- |
| `create_objective` | `name`, `prose`, `formal?`, `tags?`, `domain?`, `extendedObjectiveBoxIds?`, `sourceHash?` |
| `create_coverage` | `objectiveBoxId`, `serviceId?`, `benchmarkId?` (the service RUNS that benchmark) |
| `create_benchmark` | `objectiveBoxId`, `name`, `description?`, `caseDescriptors?`, `performanceMetrics?` |
| `create_result` | `benchmarkId`, `serviceId`, `data` (`[{ caseMeta, metricsValues }]`), `notes?`, `timestamp?` |
| `submit_signed_transaction` | `signedTransaction` (external signing, step 2) |

All of them accept `tokenAmount?` (default 1) and `address?` (external signing).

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
   (an unsigned EIP-12 transaction, `UnsignedSigner.finalize` in `reputation-system/node` returns Fleet SDK `builtTx.toEIP12Object()`). The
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

Until the Objective Type NFT is minted (`OBJECTIVE_TYPE_ID` in
`src/lib/registry/core.mjs`), `create_objective` fails with a "placeholder" error
and publishes nothing.

### No repeated code

`mcp/publish.mjs` only connects things that already exist:

- What goes on chain (Type NFT, R5 pointer, R9 content) is built by
  `buildObjectiveOpinion`, `buildCoverageOpinion`, `buildBenchmarkOpinion` and
  `buildResultOpinion` in `src/lib/registry/core.mjs`. The web app
  (`src/lib/ergoProvider.ts`) uses the same functions.
- The transaction, the signers (`SeedSigner`, `UnsignedSigner`) and
  `convertToRPBox` come from `reputation-system/node`.

### Tests

`npx vitest run mcp` runs two files. Nothing is signed with a real key and
nothing is broadcast.

- `mcp/publish.test.mjs`: mocked `fetch` and mocked `create_opinion_with_signer`,
  public BIP-39 test seed. It checks signer selection, the content of the four
  uploads and `submit_signed_transaction`.
- `mcp/publish.unsigned.test.mjs`: the real `create_opinion_with_signer` with the
  real `UnsignedSigner` and Fleet SDK; only `fetch` (explorer) is mocked. It
  proves that a real unsigned EIP-12 transaction comes out (inputs without
  `spendingProof`, Type NFT in R4, pointer in R5) and that no request other than
  GET is made.

Limits: mock-chain is not used, and the internal path (`SeedSigner` signing and
posting to a node) is not run end to end, because that needs a node to accept
the transaction.

## Inheritance of MCPs from the libraries (forum-application, source-application)

`TODO.md` asks that `reputation-system`, `forum-application` and
`source-application` get publish actions in their own MCPs, and that apps like
this registry inherit them. Those repositories are not in this workspace. This
is what is visible from the installed packages (`node_modules`, `package.json`):

- `reputation-system` exports a Node entry, `reputation-system/node`, with the
  `Signer` abstraction (`SeedSigner`, `UnsignedSigner`), `create_opinion_with_signer`
  and `create_profile_with_signer`. This registry uses it. Its `package.json` has
  the script `"mcp": "node mcp/server.mjs"` and `@modelcontextprotocol/sdk`.
- `forum-application` has the same `"mcp"` script and MCP SDK. `source-application`
  has no `"mcp"` script yet.
- All three set `"files": ["dist", ...]`. The `mcp/` folder is NOT published in
  the package, and the default export is the Svelte entry (not importable from
  plain Node). So an app cannot inherit an MCP today by installing the package.
- Only `reputation-system` has a Node-safe entry. `forum-application` and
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
   functions should live once, in `reputation-system/node`, and the other
   libraries and apps should reuse them. `submit_signed_transaction` should be
   defined once in `reputation-system` and inherited too.
5. When the libraries ship this, remove from this registry anything that
   duplicates it, and add the inherited lists to `server.mjs`.

