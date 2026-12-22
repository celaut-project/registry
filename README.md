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
| **Publish** (create objectives, coverages, benchmarks, results) | **`sigma-reputation-system` TypeScript library** | `createReputationBox({...})` — see [REPUTATION_LIBRARY.md](./REPUTATION_LIBRARY.md) and the example below. Requires a connected Ergo wallet. |

- **No `nodo` CLI and no standalone Celaut Registry CLI exists** for reading or publishing objectives. Agents read through the MCP server; humans/apps publish through the `sigma-reputation-system` library (typically from the Svelte web app in this repo). A CLI is **not on the roadmap and not yet shipped** — if that changes it will be documented here.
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
   https://github.com/reputation-systems/sigma-reputation-system

4. **Forum Application** (on-chain comments on any entity)
   https://github.com/reputation-systems/forum-application

---

## The Types / Entities (official schema)

Each type is an **opinion type descriptor**, not a Type NFT. The descriptor files are
in [`descriptors/opinion_types/`](./descriptors/opinion_types/). They are kept in this
repository, because a node does not need to know them. The boxes
are boxes of the reputation proof contract
[`ergo-reputation-proof`](https://github.com/celaut-project/nodo/blob/dev/contract/descriptors/contracts/reputation/ergo-reputation-proof.descriptor)
(the registry reads its ErgoTree, template hash and id from `sigma-reputation-system`):

- **token 0** = the proof token; its amount in the box is the weight of the opinion
- **R4** = the 32 bytes of the blake2b-256 digest of the **formal** of the opinion type.
  No Type NFT, no data input, no minting per type.
- **R5** = the object: the exact bytes that the formal of the type gives (below)
- **R6** = `(locked, (object_digest, content_digest))`: a Boolean and a pair of Booleans.
  `content_digest = false`: R9 is the content (mode inline). `content_digest = true`: R9 is
  the blake2b-256 digest of the content (mode id); the reader gets the content by that digest
  (a source-application FILE_SOURCE) and uses it only if the digest matches.
  `object_digest = true` means that R5 is the digest of the object (mode digest); the
  registry skips these boxes, because it knows an opinion by its object. A box whose R6 is
  one Boolean or a pair of Booleans (the old contracts) is skipped.
- **R7** = the propositionBytes of the owner
- **R8** = polarity (`true` = positive, `false` = negative, for example a dispute)
- **R9** = the content, or its digest (mode id). At most 4096 bytes.

A box whose R5 is its own proof token id is a reserve box, not an opinion.

**Ids, not box ids.** Anybody can recreate any box (also a locked one) through the
public top-up path, and that changes its box id. So every reference is an id
`<type>:<digest>` (rule 6.3 of nodo `contract/descriptors/REASON.md`; with
blake2b-256, `<type>` is `0e5751c0…3fa8`). The id is in base 16, and both parts have
the same length for one hash type. In a register, an id is the bytes of `Hash.type`
then the bytes of `Hash.value`. Inside a JSON content, an id is the base 16 text of
those bytes, with no colon.

| Entity | R5 (object) | Content (R9, or its digest in mode id) | Its id |
|---|---|---|---|
| Objective | the 32 bytes of the digest of the UTF-8 bytes of its formal | canonical JSON `{domain, extends, formal, name, prose, source, tags}` | `blake2b-256` of the formal (= R5) |
| Benchmark | the objective (32 bytes) | canonical JSON `{case_descriptors, description, name, objective, performance_metrics, source}`; each descriptor and metric has a `unit` | the opinion id of the content |
| Result | the benchmark id (`Hash.type` then `Hash.value`) | canonical JSON `{benchmark, data, notes, service, source, timestamp}`; the numbers are safe integers in the unit of the benchmark | the opinion id of the content |
| Coverage (objective-coverage) | the objective (32 bytes) | `Hash.type` then `Hash.value` of a service (bytes) | none |
| Runner (benchmark-runner) | the benchmark id | `Hash.type` then `Hash.value` of a service (bytes) | none |
| Network definition | the 32 bytes of the digest of the canonical bytes of its formal | canonical JSON `{formal, name, prose}` | `blake2b-256` of the canonical formal (= R5) |
| Trust framework | the network id (32 bytes) | canonical JSON `{actions: [{access, name, trust}]}`, sorted by name | the opinion id of the content |
| Service data | the service id (`Hash.type` then `Hash.value`) | a serialized `celaut.Service` fragment (bytes) | none |
| Service metadata | the service id | canonical JSON `{description, name, tags}` | none |
| Objective artifact | the objective (32 bytes) | canonical JSON `{description, file, media_type, role, title}`; `file` is the blake2b-256 id of an image | the opinion id of the content |
| Descriptor synonym | UTF-8 text `<id>,<id>`: two formal ids, sorted | empty, or a derivation (lines of text) | none |
| Descriptor subset | UTF-8 text `<id>,<id>`: the subset, then the whole | empty | none |

### Artifacts and the landing page of an objective

`objective-artifact` says that an image belongs to an objective, with a role: `cover`, `logo`
or `gallery`. A negative opinion with the same content rejects it. The box holds the id of the
file only; a file-source opinion (source-application) gives a link to the bytes. The host of
the link must allow the web app to read it (CORS).

Each objective has a landing page (`?landing=<objective id>`, or the button **Landing page**
of the objective). Nobody writes it: the web app makes it from the opinions with fixed rules
(`src/lib/landing.ts`).

- The score of an image is the ERG of the profiles for it, less the ERG of the profiles
  against it. A profile counts one time.
- The page shows an image with a score of more than 0, or with a score of 0 and more token
  amount for it than against it. The other images are in a closed list.
- The cover and the logo are the best shown image of each role. The other shown images are
  in the gallery. The opinions on the cover and the logo are in a closed list.
- The services are in the order of their score ([SCORE.md](./SCORE.md)), then of their
  reputation. The page shows a service by its id only, never by a name: a name can mislead.

Between the header and the solutions, the page places the images of the gallery and the
forum comments (forum-application) about the objective and about each image. It shows only
the comments of profiles that burned ERG, with the most reputation first, and no spam. Each
image has its own thread: its topic is the id of its content.

The reader chooses the layout in **Settings**: `magazine` (default), `collage` or `story`.
The places of the pieces come from the id of the objective, so the page is the same for
everyone and on each visit.

The web app reads images of at most 5 MB, checks their id and their type, and shows them as
`data:` URLs, so that code inside an SVG cannot reach the page.

### Claims about descriptors

`descriptor-synonym` says that two formals have one meaning. `descriptor-subset` says that
the first formal is a subset of the second. A positive opinion makes the claim, and a
negative opinion rejects it.

The object is two ids `<type>:<digest>` as text, with one comma and no other byte. Each
part has 64 lowercase hex characters. The two ids are different and have the same hash
type. The ids of a synonym are sorted by their bytes.

The content of a synonym can be a derivation, which a reader checks with the two formals:
a line `from=<id>` with one of the two ids, then one line `<old id>=<new id>` for each
replaced id, sorted by their bytes and separated by one byte 10, with no byte 10 at the end.

To publish, use `buildSynonymOpinion` or `buildSubsetOpinion` (MCP:
`create_descriptor_synonym`, `create_descriptor_subset`). To read, use
`loadDescriptorClaims(formalId)` (MCP: `load_descriptor_claims`). The Explorer matches R5
only as a whole, so the reader searches by type and filters by the id.

In the web app, the **Claims** tab publishes an opinion on a claim (`ClaimsPage.svelte`),
lists the claims by formal id, and lets the user support or reject a listed claim.

These two types are types of the node (nodo): their descriptor files are byte-for-byte
copies of the files of nodo, so the two projects use one R4.

The opinion id of a content is the blake2b-256 digest of its bytes. The writer
serializes JSON as the canonical JSON of RFC 8785 (members sorted by UTF-16 code
units, no white space, numbers as ECMAScript writes them), so one content gives one
id. The reader refuses a content that is not canonical: white space, another order of
the members, a member two times, an escape that the writer does not use, a number in
another form, a BOM, or a lone surrogate. See `canonicalize` and `parseCanonicalJson`
in `src/lib/registry/core.mjs`.

**Content modes.** `inline`: R9 is the content. `id`: R9 is the blake2b-256 digest of
the content. The default is `auto`: mode id when the content has more than 2048 bytes
(`MAX_INLINE_CONTENT_BYTES` of sigma-reputation-system). A benchmark and a result are always
in mode id. The bytes of a content in mode id come from the ContentStore of
source-application (`src/lib/contentStore.ts`): it finds the file-source opinions of the
digest, downloads their links, and gives the first bytes with that digest. The registry
has no hosting. When a publisher writes in mode id, the publisher can give a link
where the bytes are. The registry then publishes a file-source of the content with that
link (`ContentSourceOffer` in `src/lib/types.ts`), after the opinion. If the offer uses
the proof that paid the opinion, wait until the opinion is confirmed: the opinion spent
the reserve box of that proof.

In the interface, the forms of an objective, a benchmark and a result have the optional
field "Link to the content" (`ContentLinkField.svelte`). The forms of a benchmark have a
`unit` for each metric and each case descriptor, and the form of a result takes integers.
The form of a network definition asks for a name.

Many publishers can publish on one objective (one formal): the reader groups the
opinions by object and weighs them by amount and polarity. The registry publishes its
opinions with `locked = false` (the author can change them).

| Type | Descriptor id (R4 is the part after the colon) |
|---|---|
| `objective` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:01022a950cf4942ad382f2b04c0da27ab35d2c0bf3105539542b730254319deb` |
| `objective-benchmark` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:48a2a054085b1d30e89583f0d0f5238e37d77097e41c0856f44abd491105148b` |
| `benchmark-result` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:10bc436725eb7c31f5c3f210a612ae630dec4c8628b0b8ea5c3fc0b2f5e3eec4` |
| `objective-coverage` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:24436ce3005d6a2e822ead8c7ddad99a9b42f1c560cc02552d796a005d282f2c` |
| `benchmark-runner` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:3eaf50fcd6597121a7bae91913381aea6d7243ffa95923a5ff5c62595947cfe8` |
| `network-definition` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:6cccd21a3d3d34e2da43ec585044b18f38b1ad1f6cab5fd9d7a1f4acc24a34d6` |
| `dependency-trust-framework` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:21c563cb615625026d2121cf9a014a648a4b6625eafbd8a7f3fe47671480bd6e` |
| `service-data` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:9a86086b92f46f7e9638180916f99c3abae94657c91821804692031fbc25ccda` |
| `service-metadata` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:4cb6a4a72c900836ae28bfec58d72cc7152ce5ca68c93d3c6328b8db29fc1920` |
| `objective-artifact` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:9fe135ce0597ef2817442b471df38e2242962d16df0ff73b9c7076f31ff50251` |
| `descriptor-synonym` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:8667fe083aa537cb5b9b79bc067856dc620642dfb688d66b8d03c219f5e1ed0b` |
| `descriptor-subset` | `0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8:184a1ebf68416074882ea3a038f40f1e1b8cc81d751d85d0e1cfefa813c11462` |

The generated map `src/lib/registry/opinionTypes.generated.mjs` (from
`node scripts/opinion-types.mjs`) is the single source of truth for these R4 values in
this repo; `src/lib/registry/opinionTypes.test.mjs` recomputes them, compares the
files with nodo, and checks that each cited id exists in nodo, in the descriptors of
sigma-reputation-system, or among these types. The contract constants (ErgoTree, template
hash, protocol id) are not in this map: they come from `sigma-reputation-system`, so the
registry keeps no copy of the protocol file. The type `network-definition` replaces the
old type `strict-definition`.

> **Status.** The reputation-systems authors accepted the new script. Nothing was
> published with the old types, so the ids changed with no migration. Boxes of the old
> contract (Type NFTs) are not read: the old ErgoTree keeps their tokens and ERG, so
> reputation starts again from zero. A reserve box has R4 = `PROOF_DESCRIPTION_TYPE_ID`
> of sigma-reputation-system.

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
`build*Opinion` functions) and `src/lib/registry/opinionTx.mjs` (a wrapper of
`create_opinion_with_signer` of `sigma-reputation-system`). The web app and the MCP server
use the same two modules.

```typescript
import { buildObjectiveOpinion } from '$lib/registry/core.mjs';
import { parseReserveBox, publishOpinionWithSigner, NautilusSigner } from '$lib/registry/opinionTx.mjs';

const plan = buildObjectiveOpinion({ name: 'Optimal XAU/BTC', prose: '…', formal: 'objective=…' });
// plan.r4 = digest of the formal of the type, plan.object = 32 bytes, plan.content = the bytes
const reserve = parseReserveBox(reserveBoxFromExplorer); // R5 = its proof token id
await publishOpinionWithSigner(new NautilusSigner(), explorerUri, reserve, plan, 1);
```

Known limit: `create_opinion` takes a content that is text or JSON. The types
objective-coverage, benchmark-runner and service-data have a content that is bytes.
`opinionTx.mjs` writes these with a local builder of the same transaction, until the
library takes a `Uint8Array`.

---

## Discovering objectives (agent read path)

Agents read the registry through the MCP server. Only `load_objectives` takes no
arguments — the other tools need an `objectiveId` or `benchmarkId` (ids
`<type>:<digest>`, not box ids) you can only obtain by listing objectives first. So
discovery always starts the same way:

1. **`load_objectives`** (no args) → pick an `id` from the returned objectives.
2. **`load_objective_tree`** `{ objectiveId }` → the whole tree (coverages, benchmarks, results) in one call.

`list_types` returns each type with its id and R4, `describe_opinion_types` adds the descriptor
text, and `compute_type_id` gives the id of a formal.

See [MCP.md](./MCP.md) for the full tool signatures and a worked example.

---

## Comments with Forum Application

Any Service, Objective, Result or Benchmark can have on-chain discussion. The id of a topic
is `Hash.type` then the digest of the thing, in base 16 (`topicOfId` in
`src/lib/forumTopic.ts`):

| Thing | Topic |
| --- | --- |
| Objective | its id (the id of its formal), with no colon |
| Benchmark, Result | its id (the id of its content), with no colon |
| Service | its id, with no colon |
| Relation of two objectives | `topicIdFromPair` of the two objects (32 bytes each), in the order of their bytes |

The topic of a relation does not depend on the order of the two objectives or on a block
height. A box id is never a topic.

```svelte
<script>
  import { Forum } from 'forum-application';
  import { topicOfId } from '$lib/forumTopic';
</script>

<Forum topic_id={topicOfId(objective.id)} />
```

---

## UI flow

1. **Home page** (single-page app; deep links use `?objective=<objective id>`) → Objectives gallery (ordered by reputation).
2. Click an Objective → its coverages and benchmarks, and (with `applyObjectiveInheritance`, see [MCP.md](./MCP.md#extended-objectives)) those of the objectives it extends. The MCP server's `load_objective_tree` does the same.
3. Shows a comparative table + full **Forum section**.
4. AI agents consume the same data via the Celaut node.

---
