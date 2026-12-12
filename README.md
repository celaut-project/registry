# Celaut Registry

**The decentralized "App Store of problems" for AI agents on Celaut + Ergo**

**Celaut Registry** is a **100% on-chain**, serverless, trustless registry where the **problems (objectives)** are the protagonists.

Instead of searching for Celaut services directly, you search for an **objective** ("Optimal XAU/BTC Performance", "Sat-sorter", etc.) and inside it you automatically find:

- Services that cover it (Coverage)
- Real comparative benchmarks
- Community comments and discussion
- Smart ranking by reputation and verifiable metrics

All built on **Ergo + Celaut**, with **skin-in-the-game** native to the reputation system.

---

## Interface surface — how to reach this registry

There are exactly two ways to interact with the registry, and there is **no CLI at this time**:

| Purpose | Interface | How |
|---|---|---|
| **Read** (discover objectives, coverages, benchmarks, results) | **MCP server** (read-only) | `npm run mcp` — see [MCP.md](./MCP.md). Wire it into any MCP client (Claude, etc.). |
| **Publish** (create objectives, coverages, benchmarks, results) | **`reputation-system` TypeScript library** | `createReputationBox({...})` — see [REPUTATION_LIBRARY.md](./REPUTATION_LIBRARY.md) and the example below. Requires a connected Ergo wallet. |

- **No `nodo` CLI and no standalone Celaut Registry CLI exists** for reading or publishing objectives. Agents read through the MCP server; humans/apps publish through the `reputation-system` library (typically from the Svelte web app in this repo). A CLI is **not on the roadmap and not yet shipped** — if that changes it will be documented here.
- The MCP server is read-only by design: it never creates or mutates on-chain state. See the "Explicitly omitted" section of [MCP.md](./MCP.md).

---

## Philosophy and motivation

Celaut has **no** central service registry (by decentralized design).
**Celaut Registry** solves this by inverting the model:

- AI agents search for **problems**, not solutions.
- A single comparative **Result** says more than 100 loose opinions.
- Objectives **compose** (they reference other objectives) → duplicates resolve organically and in a decentralized way.
- **Everything is opinion with skin-in-the-game → nobody spams without risking reputation.**

---

## The main libraries (all official, from ergo-basics and reputation-systems)

1. **Base template**
   https://github.com/ergo-basics/template
   (Svelte 4 + Vite + Tailwind + Ergo Explorer integration)

2. **Wallet Svelte Component** (real connection to Nautilus and SAFEW)
   https://github.com/ergo-basics/wallet-svelte-component
   Ready-to-use component with reactive stores and full Ergo support.

3. **Reputation System** (core of types and reputation)
   https://github.com/reputation-systems/reputation-system

4. **Forum Application** (on-chain comments on any entity)
   https://github.com/reputation-systems/forum-application

---

## The Types / Entities (official schema)

Each type is an **opinion type descriptor**, not a Type NFT. The descriptor files are
in [`descriptors/opinion_types/`](./descriptors/opinion_types/) (copies of
`nodo/contract/descriptors/opinion_types/`, where they are kept and checked). The boxes
are boxes of the reputation proof contract
[`ergo-reputation-proof`](./descriptors/contracts/reputation/ergo-reputation-proof.descriptor):

- **token 0** = the proof token; its amount in the box is the weight of the opinion
- **R4** = the 32 bytes of the blake2b-256 digest of the **formal** of the opinion type.
  No Type NFT, no data input, no minting per type.
- **R5** = the object: the exact bytes that the formal of the type gives (below)
- **R6** = `(locked, id)`, a pair of Booleans. `id = false`: R9 is the content
  (mode inline). `id = true`: R9 is the blake2b-256 digest of the content (mode id);
  the reader gets the content by that digest (a source-application FILE_SOURCE) and
  uses it only if the digest matches. A box whose R6 is one Boolean (the old contract)
  is skipped.
- **R7** = the propositionBytes of the owner
- **R8** = polarity (`true` = positive, `false` = negative, for example a dispute)
- **R9** = the content, or its digest (mode id). At most 4096 bytes.

A box whose R5 is its own proof token id is a reserve box, not an opinion.

**Ids, not box ids.** Anybody can recreate any box (also a locked one) through the
public top-up path, and that changes its box id. So every reference is an id
`<type>:<digest>` (rule 6.3 of nodo `contract/descriptors/REASON.md`; with
blake2b-256, `<type>` is `0e5751c0…e3a8`):

| Entity | R5 (object) | R9 (content) | Its id |
|---|---|---|---|
| Objective | id of the UTF-8 bytes of its formal | JSON `{domain, extends, formal, name, prose, source, tags}` | id of the formal (= R5) |
| Benchmark | the objective id | JSON `{case_descriptors, description, name, objective, performance_metrics, source}` | id of the content |
| Result | the benchmark id | JSON `{data, notes, service, source, timestamp}` | id of the content |
| Coverage (objective-coverage) | the objective id | the service id text | — |
| Runner (benchmark-runner) | the benchmark id | the service id text | — |
| Strict definition | id of its member formal | JSON `{formal, kind, prose, tag}` | id of the formal (= R5) |
| Trust framework | the strict definition id | JSON `{actions: [{access, name, trust}]}` | id of the content |
| Service data | the service id text | a serialized `celaut.Service` fragment (protobuf) | — |
| Service metadata | the service id text | JSON `{description, name, tags}` | — |

The writer serializes JSON content exactly (members sorted by their bytes, no white
space), so one content gives one id. The reader refuses a member two times, other
members, and lone surrogate escapes, and reads a number as an exact decimal.

Many publishers can publish on one objective (one formal): the reader groups the
opinions by object and weighs them by amount and polarity. The registry locks the
opinions that it writes, also results and coverages (an earlier version of this file
said that results and coverages were updatable; the code always locked them).

| Type | Descriptor id (R4 is the part after the colon) |
|---|---|
| `objective` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:9accb0b8845507306308f561363ac836a4266be3c60e440400afe82f51298493` |
| `objective-benchmark` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:f045df93cfe34230010589149e15bc5bce6dd97fd3887ca16f7f29cf08976fda` |
| `benchmark-result` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:89a7ed0cf86328db79842b648be916558aafb52197399e5ecdd7c4136a7107ae` |
| `objective-coverage` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:917bc9028e5743a91891d5180310ac733cf342a827c82a9bcb0123bbe9490816` |
| `benchmark-runner` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:c5acc33f9792be7078f5cc474a3a494fdca117ad1cf1d2429ccceb4f93a680b7` |
| `strict-definition` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:cbf6004ef3db087eee8aee66fe239a18e0ae33f61e32ea193c9bc17a5e288e6e` |
| `dependency-trust-framework` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:bd76dfecc247e0062dc4347be1074ef4dccdd35b0e8f4d9175d62a9265da3d29` |
| `service-data` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:2231cc49f0842416867d3acd97843f0390875bf222a7d6cfc81c67ad559541c1` |
| `service-metadata` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:f72b88aa07ef61afd52c3ea4672b767501b990c9d7265e8054649a6b8efe0873` |

The generated map `src/lib/registry/opinionTypes.generated.mjs` (from
`node scripts/opinion-types.mjs`) is the single source of truth for these R4 values in
this repo; `src/lib/registry/opinionTypes.test.mjs` recomputes them and compares the
files with nodo. After a change in nodo: `node scripts/opinion-types.mjs --sync`.

> **Status.** The new contract is not accepted by the reputation-systems authors yet
> (nodo `contract/TODO.md` section 4). The registry reads the new layout, and its
> writes are off until `CELAUT_REPUTATION_WRITES=1` (testnet or a mock chain only).
> Boxes of the old contract (Type NFTs) are not read: the old ErgoTree keeps their
> tokens and ERG, so reputation starts again from zero.

---

## Wallet integration (wallet-svelte-component)

This is the official component used for all wallet connection.
It installs with a single command and is used like this:

```svelte
<script>
  import { 
    WalletButton, 
    WalletAddressChangeHandler,
    walletConnected,
    walletAddress,
    walletBalance,
    walletManager 
  } from 'wallet-svelte-component';
</script>

<header>
  <WalletButton explorerUrl="https://explorer.ergoplatform.com" />
</header>

{#if $walletConnected}
  <p>Connected: {$walletAddress}</p>
  <p>Balance: {Number($walletBalance.nanoErgs) / 1e9} ERG</p>
{/if}

<WalletAddressChangeHandler />
```

Useful functions:
- `walletManager.connectWallet('nautilus')`
- `walletManager.disconnectWallet()`
- `walletManager.refreshBalance()`

The component auto-detects Nautilus and SAFEW and manages all reactive state.

---

## How to create and publish entities

Publishing goes through `src/lib/registry/core.mjs` (what goes on chain: the
`build*Opinion` functions) and `src/lib/registry/proofTx.mjs` (the Fleet SDK
transaction of the new contract). The web app and the MCP server use the same two
modules. The `reputation-system` library still writes the old layout (Type NFT in R4,
Boolean R6), so it is used only for its wallet signers until it is updated.

```typescript
import { buildObjectiveOpinion } from '$lib/registry/core.mjs';
import { parseReserveBox, publishOpinionWithSigner, nautilusSigner } from '$lib/registry/proofTx.mjs';

const plan = buildObjectiveOpinion({ name: 'Optimal XAU/BTC', prose: '…', formal: 'objective=…' });
// plan.r4 = digest of the objective formal, plan.object = UTF-8 of plan.id, plan.r9 = content
const reserve = parseReserveBox(reserveBoxFromExplorer); // R5 = its proof token id
await publishOpinionWithSigner(nautilusSigner, reserve, plan, 1);
```

---

## Discovering objectives (agent read path)

Agents read the registry through the MCP server. Only `load_objectives` takes no
arguments — the other tools need an `objectiveId` or `benchmarkId` (ids
`<type>:<digest>`, not box ids) you can only obtain by listing objectives first. So
discovery always starts the same way:

1. **`load_objectives`** (no args) → pick an `id` from the returned objectives.
2. **`load_objective_tree`** `{ objectiveId }` → the whole tree (coverages, benchmarks, results) in one call.

`describe_opinion_types` returns each type with its id, R4 and descriptor text.

See [MCP.md](./MCP.md) for the full tool signatures and a worked example.

---

## Comments with Forum Application

Any Service, Objective, Result, Benchmark or Coverage can have on-chain discussion:

```svelte
<script>
  import { Forum } from 'forum-application';
</script>

<Forum 
  topicIdentifier={currentBoxId}  // or service_id ... 
  reputationTokenId={globalRepToken}
/>
```

---

## UI flow

1. **Home page** (single-page app; deep links use `?objective=<objective id>`) → Objectives gallery (ordered by reputation).
2. Click an Objective → its coverages and benchmarks, and (with `applyObjectiveInheritance`, see [MCP.md](./MCP.md#extended-objectives)) those of the objectives it extends. The MCP server's `load_objective_tree` does the same.
3. Shows a comparative table + full **Forum section**.
4. AI agents consume the same data via the Celaut node.

---
