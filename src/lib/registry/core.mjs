// @ts-nocheck — plain-ESM runtime module shared by the Vite app and the Node
// MCP server; it mirrors the shapes documented in src/lib/types, but is not
// itself TypeScript-checked (it must run untranspiled under bare Node).
/**
 * Celaut Registry — framework-agnostic data core.
 *
 * This is the SINGLE source of truth of the registry for the layout of the
 * reputation proof (nodo contract/descriptors/contracts/reputation/
 * ergo-reputation-proof.descriptor):
 *
 *   token 0  the proof token; its amount is the weight of the opinion
 *   R4       the 32 bytes of the blake2b-256 digest of the formal of the opinion
 *            type (no Type NFT, no data input)
 *   R5       the object bytes, exactly as the formal of the type gives them
 *   R6       (locked, id): a pair of Booleans
 *   R7       the propositionBytes of the owner
 *   R8       polarity (true = positive)
 *   R9       the content (id = false) or the blake2b-256 digest of the content (id = true)
 *
 * The opinion types are the descriptor files in descriptors/opinion_types/ (kept in
 * this repository; a node does not need them). Their R4 and the ErgoTree come from
 * `opinionTypes.generated.mjs` (scripts/opinion-types.mjs). No R4 is typed by hand.
 *
 * It is plain ESM with no Svelte/Vite/`reputation-system` dependency, so it loads
 * unchanged in the Vite web app, the MCP server (`mcp/*.mjs`) and plain Node.
 */
import { SColl, SByte, SBool, SPair, decode } from '@fleet-sdk/serializer';
import { blake2b256, hex } from '@fleet-sdk/crypto';
import {
  HASH_TYPE,
  OPINION_TYPES,
  REPUTATION_ERGO_TREE,
  REPUTATION_TREE_HASH,
  REPUTATION_PROTOCOL_ID
} from './opinionTypes.generated.mjs';

export { HASH_TYPE, OPINION_TYPES, REPUTATION_ERGO_TREE, REPUTATION_TREE_HASH, REPUTATION_PROTOCOL_ID };

// ── Opinion types ───────────────────────────────────────────────────────────

/** The names of the registry opinion types (the line name of each formal). */
export const TYPE = Object.freeze({
  OBJECTIVE: 'objective',
  BENCHMARK: 'objective-benchmark',
  RESULT: 'benchmark-result',
  COVERAGE: 'objective-coverage',
  RUNNER: 'benchmark-runner',
  STRICT_DEFINITION: 'strict-definition',
  TRUST_FRAMEWORK: 'dependency-trust-framework',
  SERVICE_DATA: 'service-data',
  SERVICE_METADATA: 'service-metadata'
});

/** R4 hex -> type name. A reader skips an R4 that is not in this map. */
export const OPINION_TYPE_BY_R4 = new Map(Object.entries(OPINION_TYPES).map(([name, t]) => [t.r4Hex, name]));

/** The R4 (hex digest of the formal) of a type name. */
export function r4Of(typeName) {
  const t = OPINION_TYPES[typeName];
  if (!t) throw new Error(`Unknown opinion type: ${typeName}`);
  return t.r4Hex;
}

export const DEFAULT_EXPLORER_API =
  (typeof process !== 'undefined' && process.env && process.env.CELAUT_EXPLORER_API) ||
  'https://api.ergoplatform.com';

/** An Ergo box holds at most 4096 bytes; a reader skips an R9 that is larger. */
export const MAX_R9_BYTES = 4096;
const MAX_BOX_BYTES = 4096;
const LIMIT_PER_PAGE = 100;

// ── Bytes and ids ───────────────────────────────────────────────────────────

const utf8 = new TextEncoder();
export const utf8Bytes = (s) => utf8.encode(String(s));

/** Strict UTF-8 decode; undefined if the bytes are not UTF-8. */
export function utf8Text(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function hexToBytes(h) {
  if (typeof h !== 'string' || h.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(h)) return undefined;
  return hex.decode(h.toLowerCase());
}

export const bytesToHex = (b) => hex.encode(b);

export const blake2bHex = (bytes) => hex.encode(blake2b256(bytes));

/** The id `<type>:<digest>` (rule 6.3) of bytes, with blake2b-256. */
export const idOfBytes = (bytes) => `${HASH_TYPE}:${blake2bHex(bytes)}`;

/** An id `<type>:<digest>`: 64 hex for the type, an even count of hex for the digest. */
const ANY_ID_RE = /^[0-9a-f]{64}:(?:[0-9a-f]{2})+$/;
const BLAKE2B_ID_RE = new RegExp(`^${HASH_TYPE}:[0-9a-f]{64}$`);

/** True for an id `<type>:<digest>` with any hash type. */
export const isId = (v) => typeof v === 'string' && ANY_ID_RE.test(v);
/** True for an id `<blake2b type>:<blake2b digest>`. */
export const isBlake2bId = (v) => typeof v === 'string' && BLAKE2B_ID_RE.test(v);
/** True for a service id. The type of the hash stays in the text (rule 6.4). */
export const isServiceId = isId;

/** The objective id: the id of the UTF-8 bytes of the formal of the objective. */
export const objectiveIdOf = (formal) => idOfBytes(utf8Bytes(formal));
/** The strict definition id: the id of the UTF-8 bytes of its member formal. */
export const definitionIdOf = objectiveIdOf;

// ── Strict JSON (the content rule of the JSON types) ──────────────────────────
//
// The JSON opinion types say: one JSON object, no member name two times, only the
// listed members, no lone surrogate escapes, and a number is an exact decimal.
// JSON.parse keeps the last of two equal names and gives binary floats, so the
// reader uses this parser. A number is a JsonNumber that keeps its text.

export class JsonNumber {
  constructor(raw) {
    this.raw = raw;
    this.value = Number(raw);
  }
  toJSON() {
    return this.value;
  }
}

const isNum = (v) => v instanceof JsonNumber;

/** Parse JSON text with the strict rules; throws on any fault. */
export function parseStrictJson(text) {
  let i = 0;
  const ws = () => {
    while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++;
  };
  const fail = (m) => {
    throw new Error(`JSON: ${m} at ${i}`);
  };
  const str = () => {
    if (text[i] !== '"') fail('string expected');
    i++;
    let out = '';
    let pendingHigh = false;
    while (true) {
      if (i >= text.length) fail('open string');
      const c = text[i];
      if (c === '"') {
        if (pendingHigh) fail('lone surrogate');
        i++;
        return out;
      }
      if (c < ' ') fail('control character in string');
      if (c === '\\') {
        const e = text[i + 1];
        i += 2;
        if (e === 'u') {
          const h = text.slice(i, i + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(h)) fail('bad \\u escape');
          i += 4;
          const code = parseInt(h, 16);
          if (code >= 0xdc00 && code <= 0xdfff) {
            if (!pendingHigh) fail('lone surrogate');
            pendingHigh = false;
          } else {
            if (pendingHigh) fail('lone surrogate');
            pendingHigh = code >= 0xd800 && code <= 0xdbff;
          }
          out += String.fromCharCode(code);
          continue;
        }
        if (pendingHigh) fail('lone surrogate');
        const map = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (!(e in map)) fail('bad escape');
        out += map[e];
        continue;
      }
      if (pendingHigh) fail('lone surrogate');
      out += c;
      i++;
    }
  };
  const value = () => {
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const obj = {};
      const names = new Set();
      ws();
      if (text[i] === '}') {
        i++;
        return obj;
      }
      while (true) {
        ws();
        const k = str();
        if (names.has(k)) fail(`member ${k} two times`);
        names.add(k);
        ws();
        if (text[i] !== ':') fail(': expected');
        i++;
        Object.defineProperty(obj, k, { value: value(), enumerable: true, writable: true, configurable: true });
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return obj;
        }
        fail(', or } expected');
      }
    }
    if (c === '[') {
      i++;
      const arr = [];
      ws();
      if (text[i] === ']') {
        i++;
        return arr;
      }
      while (true) {
        arr.push(value());
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return arr;
        }
        fail(', or ] expected');
      }
    }
    if (c === '"') return str();
    for (const [lit, v] of [['true', true], ['false', false], ['null', null]]) {
      if (text.startsWith(lit, i)) {
        i += lit.length;
        return v;
      }
    }
    const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(i));
    if (!m) fail('value expected');
    i += m[0].length;
    return new JsonNumber(m[0]);
  };
  const v = value();
  ws();
  if (i !== text.length) fail('extra bytes');
  return v;
}

/** The content bytes as a strict JSON object, or undefined. */
function jsonObjectOf(bytes) {
  const text = bytes ? utf8Text(bytes) : undefined;
  if (text === undefined) return undefined;
  try {
    const v = parseStrictJson(text);
    return v && typeof v === 'object' && !Array.isArray(v) && !isNum(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

const hasExactly = (obj, names) => {
  const keys = Object.keys(obj).sort();
  const want = [...names].sort();
  return keys.length === want.length && keys.every((k, j) => k === want[j]);
};
const isStr = (v) => typeof v === 'string';
const isStrArray = (v) => Array.isArray(v) && v.every(isStr);
const isSourceValue = (v) => v === null || isId(v);
const numValue = (v) => (isNum(v) ? v.value : NaN);

const compareBytes = (a, b) => {
  const x = utf8Bytes(a);
  const y = utf8Bytes(b);
  for (let j = 0; j < Math.min(x.length, y.length); j++) if (x[j] !== y[j]) return x[j] - y[j];
  return x.length - y.length;
};

/**
 * Canonical JSON bytes: members sorted by their bytes, no white space. The writer of
 * every JSON type uses it, so one content gives one byte string (and one id).
 */
export function canonicalJson(value) {
  const enc = (v) => {
    if (v === null) return 'null';
    if (isNum(v)) return v.raw;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new Error('canonicalJson: a number must be finite');
      return JSON.stringify(v);
    }
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'string') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(enc).join(',')}]`;
    if (typeof v === 'object') {
      const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort(compareBytes);
      return `{${keys.map((k) => `${JSON.stringify(k)}:${enc(v[k])}`).join(',')}}`;
    }
    throw new Error(`canonicalJson: cannot encode ${typeof v}`);
  };
  return utf8Bytes(enc(value));
}

// ── Registers ───────────────────────────────────────────────────────────────

/** A register of an Explorer box ({serializedValue, sigmaType, renderedValue}) or of a node box (hex). */
function registerConstant(reg) {
  const serialized = typeof reg === 'string' ? reg : reg?.serializedValue;
  if (typeof serialized === 'string' && serialized) {
    try {
      return decode(serialized);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function readCollByte(reg) {
  if (reg === undefined || reg === null) return undefined;
  const c = registerConstant(reg);
  if (c) return c.type.toString() === 'SColl[SByte]' ? Uint8Array.from(c.data) : undefined;
  // No serialized value: the Explorer renderedValue of a Coll[Byte] is the raw hex.
  if (reg.sigmaType && reg.sigmaType !== 'Coll[SByte]') return undefined;
  return typeof reg.renderedValue === 'string' ? hexToBytes(reg.renderedValue) : undefined;
}

function readBool(reg) {
  if (reg === undefined || reg === null) return undefined;
  const c = registerConstant(reg);
  if (c) return c.type.toString() === 'SBool' ? Boolean(c.data) : undefined;
  if (reg.sigmaType && reg.sigmaType !== 'SBoolean') return undefined;
  if (reg.renderedValue === 'true') return true;
  if (reg.renderedValue === 'false') return false;
  return undefined;
}

/** R6 as the pair (locked, id). A single Boolean (the old contract) gives undefined. */
function readBoolPair(reg) {
  if (reg === undefined || reg === null) return undefined;
  const c = registerConstant(reg);
  if (c) {
    if (c.type.toString() !== '(SBool, SBool)') return undefined;
    return [Boolean(c.data[0]), Boolean(c.data[1])];
  }
  if (reg.sigmaType && !/^\(SBoolean,\s*SBoolean\)$/.test(reg.sigmaType)) return undefined;
  const m = /^[([]\s*(true|false)\s*,\s*(true|false)\s*[)\]]$/.exec(String(reg.renderedValue ?? ''));
  return m ? [m[1] === 'true', m[2] === 'true'] : undefined;
}

/**
 * The registers of an opinion box, in serialized form, for a Fleet OutputBuilder.
 * R6 is the pair (locked, id).
 */
export function opinionRegisters({ r4, object, locked, mode, ownerPropositionBytes, positive, r9 }) {
  return {
    R4: SColl(SByte, hexToBytes(r4)).toHex(),
    R5: SColl(SByte, object).toHex(),
    R6: SPair(SBool(Boolean(locked)), SBool(mode === 'id')).toHex(),
    R7: SColl(SByte, ownerPropositionBytes).toHex(),
    R8: SBool(Boolean(positive)).toHex(),
    R9: SColl(SByte, r9).toHex()
  };
}

/**
 * Parse an opinion box of the new layout, as nodo proof_box.parse_proof_box. Returns
 * undefined (the box is skipped) if:
 *   - the box has another ErgoTree (for example the old contract);
 *   - token 0 is missing or its amount is not more than 0;
 *   - R4, R5, R7, R8 or R9 is missing;
 *   - R6 is not a pair (locked, id) of Booleans;
 *   - R9 has more than 4096 bytes, or in mode id it is not 32 bytes;
 *   - it is a reserve box (R5 is the proof token id);
 *   - R4 is not the digest of a formal that the registry knows.
 */
export function parseOpinionBox(box) {
  if (!box || typeof box !== 'object') return undefined;
  if (box.ergoTree && box.ergoTree !== REPUTATION_ERGO_TREE) return undefined;
  const token = box.assets?.[0];
  if (!token?.tokenId) return undefined;
  let amount;
  try {
    amount = BigInt(token.amount ?? 0);
  } catch {
    return undefined;
  }
  if (amount <= 0n) return undefined;
  const regs = box.additionalRegisters || {};
  const r4 = readCollByte(regs.R4);
  const r5 = readCollByte(regs.R5);
  const r6 = readBoolPair(regs.R6);
  const r7 = readCollByte(regs.R7);
  const r8 = readBool(regs.R8);
  const r9 = readCollByte(regs.R9);
  if (!r4 || !r5 || !r6 || !r7 || r8 === undefined || !r9) return undefined;
  if (r9.length > MAX_R9_BYTES) return undefined;
  const tokenId = String(token.tokenId).toLowerCase();
  if (bytesToHex(r5) === tokenId) return undefined;
  const r4Hex = bytesToHex(r4);
  const type = OPINION_TYPE_BY_R4.get(r4Hex);
  if (!type) return undefined;
  const [locked, idMode] = r6;
  if (idMode && r9.length !== 32) return undefined;
  return {
    boxId: box.boxId,
    type,
    r4Hex,
    tokenId,
    amount: Number(amount),
    object: r5,
    objectText: utf8Text(r5),
    locked,
    mode: idMode ? 'id' : 'inline',
    ownerHex: bytesToHex(r7),
    positive: r8,
    r9,
    /** blake2b-256 of the content: R9 in mode id, else calculated from R9. */
    contentDigest: idMode ? bytesToHex(r9) : blake2bHex(r9),
    /** The content bytes; undefined in mode id until it is resolved. */
    content: idMode ? undefined : r9,
    creationHeight: box.creationHeight ?? box.settlementHeight ?? box.inclusionHeight ?? 0
  };
}

// ── Content of mode id ──────────────────────────────────────────────────────

let contentResolver = null;

/**
 * Set the function that gets content bytes by their blake2b-256 digest (hex), for
 * boxes in mode id. The web app gives one that reads source-application FILE_SOURCE
 * boxes. The core accepts the bytes only if their digest is R9.
 */
export function setContentResolver(fn) {
  contentResolver = typeof fn === 'function' ? fn : null;
}

/** The content bytes of an opinion, or undefined if they are unknown. */
export async function resolveContent(op, resolver = contentResolver) {
  if (op.content) return op.content;
  if (!resolver) return undefined;
  try {
    const bytes = await resolver(op.contentDigest);
    const b = bytes instanceof Uint8Array ? bytes : bytes ? new Uint8Array(bytes) : undefined;
    if (b && blake2bHex(b) === op.contentDigest) {
      op.content = b;
      return b;
    }
  } catch {
    // The content stays unknown; the other registers still count.
  }
  return undefined;
}

// ── Explorer search ─────────────────────────────────────────────────────────

/**
 * Async generator over the unspent boxes of the reputation contract with the R4 of a
 * type and an optional exact R5. The Explorer matches R4 and R5 on renderedValue: the
 * raw hex of the Coll[Byte], with no 0e prefix.
 */
export async function* searchBoxes(explorerUri, r4Hex, objectBytes, limit) {
  const registers = {};
  if (r4Hex) registers.R4 = r4Hex;
  if (objectBytes) registers.R5 = bytesToHex(objectBytes);
  let offset = 0;
  let total = 0;
  while (true) {
    if (limit !== undefined && total >= limit) break;
    const fetchLimit = limit !== undefined ? Math.min(LIMIT_PER_PAGE, limit - total) : LIMIT_PER_PAGE;
    const url = `${explorerUri}/api/v1/boxes/unspent/search?offset=${offset}&limit=${fetchLimit}`;
    const body = { ergoTreeTemplateHash: REPUTATION_TREE_HASH, registers, assets: [] };
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) return;
    const json = await res.json();
    const items = Array.isArray(json?.items) ? json.items : [];
    if (items.length === 0) return;
    yield items;
    total += items.length;
    offset += items.length;
    if (items.length < fetchLimit) return;
  }
}

export async function collectBoxes(r4Hex, objectBytes, limit = 100, explorerUri = DEFAULT_EXPLORER_API) {
  const all = [];
  for await (const batch of searchBoxes(explorerUri, r4Hex, objectBytes, limit)) all.push(...batch);
  return all;
}

/**
 * The opinions of one type (and one object, if given), parsed and with their content
 * resolved. The boxes that parseOpinionBox skips, and boxes of another type, are not in it.
 */
export async function loadOpinions(typeName, objectText, explorerUri = DEFAULT_EXPLORER_API, { limit = 100 } = {}) {
  const objectBytes = objectText === undefined ? undefined : utf8Bytes(objectText);
  const boxes = await collectBoxes(r4Of(typeName), objectBytes, limit, explorerUri);
  const ops = [];
  for (const box of boxes) {
    const op = parseOpinionBox(box);
    if (!op || op.type !== typeName) continue;
    if (objectText !== undefined && op.objectText !== objectText) continue;
    await resolveContent(op);
    ops.push(op);
  }
  return ops;
}

const signedWeight = (op) => (op.positive ? op.amount : -op.amount);
const opinionRef = (op) => ({
  boxId: op.boxId,
  profileId: op.tokenId,
  amount: op.amount,
  positive: op.positive,
  locked: op.locked,
  mode: op.mode
});

/**
 * Group parsed items by a key. Each group has the net weight (amount, minus for a
 * negative opinion) and the list of the opinions. The representative item is the
 * positive opinion with the largest amount that has a known content.
 */
function groupByKey(items, keyOf) {
  const groups = new Map();
  for (const it of items) {
    const key = keyOf(it);
    if (!key) continue;
    let g = groups.get(key);
    if (!g) {
      g = { key, weight: 0, opinions: [], best: undefined };
      groups.set(key, g);
    }
    g.weight += signedWeight(it.op);
    g.opinions.push(opinionRef(it.op));
    if (it.op.positive && it.parsed && (!g.best || it.op.amount > g.best.op.amount)) g.best = it;
  }
  return [...groups.values()];
}

// ── Reputation of a proof ──────────────────────────────────────────────────────

/**
 * The reputation of a proof: the ERG (nanoERG) held by the unspent boxes of the new
 * contract whose first token is the proof token (the same rule as the old library's
 * calculate_reputation, on the new ErgoTree). Boxes of the old contract do not count.
 */
export async function loadProofReputation(tokenId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!/^[0-9a-fA-F]{64}$/.test(tokenId || '')) return 0;
  let total = 0n;
  let offset = 0;
  while (true) {
    const res = await fetch(`${explorerUri}/api/v1/boxes/unspent/byTokenId/${tokenId}?offset=${offset}&limit=${LIMIT_PER_PAGE}`);
    if (!res.ok) break;
    const json = await res.json();
    const items = Array.isArray(json?.items) ? json.items : [];
    for (const b of items) {
      if (b.ergoTree === REPUTATION_ERGO_TREE && b.assets?.[0]?.tokenId === tokenId) total += BigInt(b.value ?? 0);
    }
    if (items.length < LIMIT_PER_PAGE) break;
    offset += items.length;
  }
  return Number(total);
}

// ── Per-type content parsers (the reader rules of each formal) ─────────────────

/** objective: the content gives the object (the id of content.formal). */
export function parseObjectiveContent(bytes, objectText) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['domain', 'extends', 'formal', 'name', 'prose', 'source', 'tags'])) return undefined;
  if (!isStr(c.domain) || !isStr(c.name) || !isStr(c.prose) || !isStrArray(c.tags)) return undefined;
  if (!isStr(c.formal) || c.formal.length === 0) return undefined;
  if (!isSourceValue(c.source)) return undefined;
  if (!isStrArray(c.extends)) return undefined;
  for (let j = 1; j < c.extends.length; j++) if (compareBytes(c.extends[j - 1], c.extends[j]) >= 0) return undefined;
  if (objectText !== undefined && objectiveIdOf(c.formal) !== objectText) return undefined;
  return c;
}

/** objective-benchmark: the member objective is the object. */
export function parseBenchmarkContent(bytes, objectText) {
  const c = jsonObjectOf(bytes);
  const members = ['case_descriptors', 'description', 'name', 'objective', 'performance_metrics', 'source'];
  if (!c || !hasExactly(c, members)) return undefined;
  if (!isStr(c.description) || !isStr(c.name) || !isStr(c.objective) || !isSourceValue(c.source)) return undefined;
  if (objectText !== undefined && c.objective !== objectText) return undefined;
  const caseOk = (d) => d && typeof d === 'object' && hasExactly(d, ['description', 'name']) && isStr(d.description) && isStr(d.name);
  const metricOk = (m) =>
    m && typeof m === 'object' && hasExactly(m, ['description', 'higher_is_better', 'name']) &&
    isStr(m.description) && isStr(m.name) && typeof m.higher_is_better === 'boolean';
  if (!Array.isArray(c.case_descriptors) || !c.case_descriptors.every(caseOk)) return undefined;
  if (!Array.isArray(c.performance_metrics) || !c.performance_metrics.every(metricOk)) return undefined;
  return c;
}

/** benchmark-result. With the benchmark, a case whose lengths do not match is dropped. */
export function parseResultContent(bytes, benchmark) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['data', 'notes', 'service', 'source', 'timestamp'])) return undefined;
  if (!isStr(c.notes) || !isServiceId(c.service) || !isSourceValue(c.source)) return undefined;
  if (!isNum(c.timestamp) || !/^(?:0|[1-9][0-9]*)$/.test(c.timestamp.raw)) return undefined;
  if (!Array.isArray(c.data)) return undefined;
  const caseOk = (d) =>
    d && typeof d === 'object' && !isNum(d) && hasExactly(d, ['case_meta', 'metrics_values']) &&
    Array.isArray(d.case_meta) && d.case_meta.every(isNum) &&
    Array.isArray(d.metrics_values) && d.metrics_values.every(isNum);
  if (!c.data.every(caseOk)) return undefined;
  const cases = benchmark
    ? c.data.filter(
        (d) =>
          d.case_meta.length === (benchmark.caseDescriptors?.length ?? 0) &&
          d.metrics_values.length === (benchmark.performanceMetrics?.length ?? 0)
      )
    : c.data;
  return { ...c, data: cases };
}

/** objective-coverage and benchmark-runner: the content is one service id, no other byte. */
export function parseServiceIdContent(bytes, { blake2bOnly = false } = {}) {
  const text = bytes ? utf8Text(bytes) : undefined;
  if (text === undefined) return undefined;
  return (blake2bOnly ? isBlake2bId(text) : isServiceId(text)) ? text : undefined;
}

const TAG_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The network form of a strict-definition formal: {actions, peer_discovery, protocol}. */
export function parseNetworkFormal(formal) {
  let v;
  try {
    v = parseStrictJson(formal);
  } catch {
    return undefined;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v) || isNum(v)) return undefined;
  if (!hasExactly(v, ['actions', 'peer_discovery', 'protocol'])) return undefined;
  if (!isStr(v.peer_discovery) || !isStr(v.protocol)) return undefined;
  const a = v.actions;
  if (!a || typeof a !== 'object' || Array.isArray(a) || isNum(a)) return undefined;
  const names = Object.keys(a);
  if (names.length === 0 || !names.every((k) => isStr(a[k]))) return undefined;
  return v;
}

/** strict-definition: the formal gives the object; the tag starts with kind + ':'. */
export function parseStrictDefinitionContent(bytes, objectText) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['formal', 'kind', 'prose', 'tag'])) return undefined;
  if (![c.formal, c.kind, c.prose, c.tag].every(isStr) || c.formal.length === 0) return undefined;
  if (!['benchmark', 'network', 'objective'].includes(c.kind)) return undefined;
  if (!c.tag.startsWith(`${c.kind}:`) || !TAG_SLUG.test(c.tag.slice(c.kind.length + 1))) return undefined;
  if (objectText !== undefined && definitionIdOf(c.formal) !== objectText) return undefined;
  if (c.kind === 'network' && !parseNetworkFormal(c.formal)) return undefined;
  return c;
}

/** dependency-trust-framework. With the network formal, the names must be its actions. */
export function parseTrustFrameworkContent(bytes, networkFormal) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['actions']) || !Array.isArray(c.actions) || c.actions.length === 0) return undefined;
  const seen = new Set();
  for (const a of c.actions) {
    if (!a || typeof a !== 'object' || isNum(a) || !hasExactly(a, ['access', 'name', 'trust'])) return undefined;
    if (!isStr(a.name) || seen.has(a.name)) return undefined;
    seen.add(a.name);
    if (![1, 2].includes(numValue(a.access)) || ![1, 2, 3].includes(numValue(a.trust))) return undefined;
  }
  if (networkFormal) {
    const want = Object.keys(networkFormal.actions);
    if (want.length !== seen.size || !want.every((n) => seen.has(n))) return undefined;
  }
  return c;
}

/** service-metadata: {description, name, tags}. */
export function parseServiceMetadataContent(bytes) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['description', 'name', 'tags'])) return undefined;
  if (!isStr(c.description) || !isStr(c.name) || !isStrArray(c.tags)) return undefined;
  return c;
}

// ── load_* (mirror src/lib/types shapes) ────────────────────────────────────

function objectiveEntity(g) {
  const best = g.best;
  const c = best.parsed;
  return {
    id: g.key,
    boxId: best.op.boxId,
    profileId: best.op.tokenId,
    name: c.name || 'Unnamed Objective',
    prose: c.prose,
    formal: c.formal,
    tags: c.tags,
    domain: c.domain,
    extends: c.extends,
    source: c.source ?? undefined,
    mode: best.op.mode,
    weight: g.weight,
    opinions: g.opinions,
    creationHeight: best.op.creationHeight
  };
}

/**
 * Every objective, one per objective id (the id of its formal). Many publishers can
 * publish on one objective: name and prose come from the heaviest positive opinion
 * with a valid content; `weight` is the net amount of all its opinions.
 */
export async function loadObjectives(explorerUri = DEFAULT_EXPLORER_API) {
  const ops = await loadOpinions(TYPE.OBJECTIVE, undefined, explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseObjectiveContent(op.content, op.objectText) : undefined }));
  return groupByKey(items, (it) => (isBlake2bId(it.op.objectText) && !(it.op.content && !it.parsed) ? it.op.objectText : undefined))
    .filter((g) => g.best)
    .map(objectiveEntity);
}

/** The id of a benchmark or a result: the id of the content (in mode id, H:R9). */
const contentIdOf = (op) => `${HASH_TYPE}:${op.contentDigest}`;

/** The benchmarks of an objective (R5 = the objective id), one per benchmark id. */
export async function loadBenchmarks(objectiveId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isBlake2bId(objectiveId)) return [];
  const ops = await loadOpinions(TYPE.BENCHMARK, objectiveId, explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseBenchmarkContent(op.content, objectiveId) : undefined }));
  return groupByKey(items, (it) => (it.op.content && !it.parsed ? undefined : contentIdOf(it.op)))
    .filter((g) => g.best)
    .map((g) => {
      const c = g.best.parsed;
      return {
        id: g.key,
        boxId: g.best.op.boxId,
        profileId: g.best.op.tokenId,
        objectiveId,
        name: c.name || 'Unnamed Benchmark',
        description: c.description,
        caseDescriptors: c.case_descriptors.map((d) => ({ name: d.name, description: d.description })),
        performanceMetrics: c.performance_metrics.map((m) => ({
          name: m.name,
          description: m.description,
          higherIsBetter: m.higher_is_better
        })),
        source: c.source ?? undefined,
        mode: g.best.op.mode,
        weight: g.weight,
        opinions: g.opinions
      };
    });
}

/**
 * The results of a benchmark (R5 = the benchmark id). With `benchmark` (its case
 * descriptors and metrics), a case whose lengths do not match is dropped.
 */
export async function loadResults(benchmarkId, explorerUri = DEFAULT_EXPLORER_API, { benchmark } = {}) {
  if (!isBlake2bId(benchmarkId)) return [];
  const ops = await loadOpinions(TYPE.RESULT, benchmarkId, explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseResultContent(op.content, benchmark) : undefined }));
  return groupByKey(items, (it) => (it.op.content && !it.parsed ? undefined : contentIdOf(it.op)))
    .filter((g) => g.best)
    .map((g) => {
      const c = g.best.parsed;
      return {
        id: g.key,
        boxId: g.best.op.boxId,
        profileId: g.best.op.tokenId,
        benchmarkId,
        serviceId: c.service,
        data: c.data.map((d) => ({
          caseMeta: d.case_meta.map(numValue),
          metricsValues: d.metrics_values.map(numValue)
        })),
        notes: c.notes,
        timestamp: numValue(c.timestamp),
        source: c.source ?? undefined,
        mode: g.best.op.mode,
        weight: g.weight,
        opinions: g.opinions
      };
    });
}

/** Opinions whose content is a service id, grouped by service and weighed. */
async function loadServiceClaims(typeName, objectText, explorerUri, opts) {
  const ops = await loadOpinions(typeName, objectText, explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseServiceIdContent(op.content, opts) : undefined }));
  return groupByKey(items, (it) => it.parsed)
    .filter((g) => g.best)
    .map((g) => ({
      boxId: g.best.op.boxId,
      profileId: g.best.op.tokenId,
      serviceId: g.key,
      weight: g.weight,
      opinions: g.opinions
    }));
}

/**
 * Coverages of an objective: objective-coverage opinions (R5 = the objective id),
 * one per service, plus the services of positive results of its benchmarks (indirect
 * coverages). A direct coverage wins over an indirect one of the same service.
 */
export async function loadCoverages(objectiveId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isBlake2bId(objectiveId)) return [];
  const direct = await loadServiceClaims(TYPE.COVERAGE, objectiveId, explorerUri);
  const benchmarks = await loadBenchmarks(objectiveId, explorerUri);
  const resultLists = await Promise.all(benchmarks.map((b) => loadResults(b.id, explorerUri, { benchmark: b })));
  const seen = new Set(direct.map((c) => c.serviceId));
  const merged = [...direct];
  for (const r of resultLists.flat()) {
    if (!r.serviceId || seen.has(r.serviceId) || r.weight <= 0) continue;
    seen.add(r.serviceId);
    merged.push({ boxId: r.boxId, profileId: r.profileId, serviceId: r.serviceId, weight: r.weight, indirect: true });
  }
  return merged;
}

/**
 * The services that RUN a benchmark: benchmark-runner opinions (R5 = the benchmark id),
 * one per service. A service with only a result is not a runner.
 */
export async function loadBenchmarkCoverages(benchmarkId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isBlake2bId(benchmarkId)) return [];
  const runners = await loadServiceClaims(TYPE.RUNNER, benchmarkId, explorerUri, { blake2bOnly: true });
  return runners.map((r) => ({ ...r, benchmarkId }));
}

// ── Extended objectives ─────────────────────────────────────────────────────────
//
// An objective that lists another objective id in `extends` inherits that objective's
// coverages and benchmarks (the extender is the "parent" in the gallery and the
// extended one is nested under it).

/**
 * The objectives that `id` extends, directly or not, nearest first. Cycle-safe: an
 * objective is visited once, `id` itself is never in the list, and an id that is not in
 * `objectives` is skipped.
 */
export function collectExtended(objectives, id) {
  const byId = new Map(objectives.map((s) => [s.id, s]));
  const start = byId.get(id);
  if (!start) return [];
  const seen = new Set([id]);
  const out = [];
  let level = [start];
  while (level.length) {
    const next = [];
    for (const objective of level) {
      for (const refId of objective.extends || []) {
        if (seen.has(refId)) continue;
        seen.add(refId);
        const target = byId.get(refId);
        if (!target) continue;
        out.push(target);
        next.push(target);
      }
    }
    level = next;
  }
  return out;
}

/** The objectives that extend `id` directly (the other direction of `extends`). */
export function collectExtenders(objectives, id) {
  return objectives.filter((s) => s.id !== id && (s.extends || []).includes(id));
}

const cloneCoverage = (c) => ({ ...c });
const cloneBenchmark = (b) => ({
  ...b,
  results: (b.results || []).map((r) => ({ ...r })),
  ...(b.coverages ? { coverages: b.coverages.map(cloneCoverage) } : {})
});
const cloneObjective = (s) => ({
  ...s,
  tags: [...(s.tags || [])],
  extends: [...(s.extends || [])],
  coverages: (s.coverages || []).map(cloneCoverage),
  benchmarks: (s.benchmarks || []).map(cloneBenchmark)
});

function dedupeBy(items, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Merge the coverages and benchmarks of the extended objectives into each objective.
 * Idempotent and cycle-safe: own entries stay first, inherited ones are appended once
 * (a coverage once per service, a benchmark once per benchmark id), and each inherited
 * entry says where it comes from (`inheritedFrom`, the id of the objective that owns it).
 * This is the one implementation: the web app (`api.ts`) and the MCP server use it.
 */
export function applyObjectiveInheritance(objectives) {
  const objectiveMap = new Map(objectives.map((objective) => [objective.id, objective]));
  const memo = new Map();
  const active = new Set();

  const resolve = (objective) => {
    const cached = memo.get(objective.id);
    if (cached) return cloneObjective(cached);
    if (active.has(objective.id)) return cloneObjective(objective);
    active.add(objective.id);

    const base = cloneObjective(objective);
    const related = (objective.extends || [])
      .map((refId) => objectiveMap.get(refId))
      .filter(Boolean)
      .map(resolve);
    const from = (parent, item) => ({ ...item, inheritedFrom: item.inheritedFrom ?? parent.id });

    base.coverages = dedupeBy(
      [...base.coverages, ...related.flatMap((r) => r.coverages.map((c) => from(r, c)))],
      (coverage) => coverage.serviceId ?? coverage.boxId
    ).map(cloneCoverage);
    base.benchmarks = dedupeBy(
      [...base.benchmarks, ...related.flatMap((r) => r.benchmarks.map((b) => from(r, b)))],
      (benchmark) => benchmark.id
    ).map(cloneBenchmark);
    base.resultCount = base.benchmarks.reduce((sum, b) => sum + (b.results || []).length, 0);

    active.delete(objective.id);
    memo.set(objective.id, base);
    return cloneObjective(base);
  };

  return objectives.map(resolve);
}

/** An objective with its own coverages, benchmarks (with results and runners) — no inheritance. */
async function loadOwnTree(objectiveId, explorerUri) {
  const [coverages, benchmarks] = await Promise.all([
    loadCoverages(objectiveId, explorerUri),
    loadBenchmarks(objectiveId, explorerUri)
  ]);
  const withDetail = await Promise.all(
    benchmarks.map(async (b) => {
      const [results, runners] = await Promise.all([
        loadResults(b.id, explorerUri, { benchmark: b }),
        loadBenchmarkCoverages(b.id, explorerUri)
      ]);
      return { ...b, results, coverages: runners };
    })
  );
  return { coverages, benchmarks: withDetail };
}

/**
 * An objective with its coverages, benchmarks, per-benchmark results and the services that
 * run each benchmark. With `inherit` (the default) the coverages and benchmarks of the
 * objectives that it extends are included (marked `inheritedFrom`), and the result says
 * which objectives those are (`extends`) and which objectives extend this one
 * (`extendedBy`). Coverages of the same service are listed once, the own one first.
 */
export async function loadObjectiveTree(objectiveId, explorerUri = DEFAULT_EXPLORER_API, { inherit = true } = {}) {
  const objectives = await loadObjectives(explorerUri);
  const objective = objectives.find((s) => s.id === objectiveId) || null;
  const own = await loadOwnTree(objectiveId, explorerUri);
  if (!inherit || !objective) {
    return {
      objective,
      ...own,
      extends: [],
      extendedBy: objective ? collectExtenders(objectives, objectiveId).map(brief) : []
    };
  }

  const extended = collectExtended(objectives, objectiveId);
  const trees = await Promise.all(extended.map((e) => loadOwnTree(e.id, explorerUri)));
  // Every objective of the chain keeps what it extends, so a chain of any depth inherits.
  const pool = [{ ...objective, ...own }, ...extended.map((e, i) => ({ ...e, ...trees[i] }))];
  const merged = applyObjectiveInheritance(pool)[0];
  return {
    objective,
    coverages: dedupeServices(merged.coverages),
    benchmarks: merged.benchmarks,
    extends: extended.map(brief),
    extendedBy: collectExtenders(objectives, objectiveId).map(brief)
  };
}

const brief = (s) => ({ id: s.id, name: s.name });

/** The same service is once (the first one wins: the own coverage, then the nearest). */
function dedupeServices(coverages) {
  const seen = new Set();
  return coverages.filter((c) => {
    if (!c.serviceId) return true;
    if (seen.has(c.serviceId)) return false;
    seen.add(c.serviceId);
    return true;
  });
}

// ── Strict definitions and trust frameworks ─────────────────────────────────

function definitionEntity(g) {
  const c = g.best.parsed;
  return {
    id: g.key,
    boxId: g.best.op.boxId,
    profileId: g.best.op.tokenId,
    content: { kind: c.kind, tag: c.tag, prose: c.prose, formal: c.formal },
    mode: g.best.op.mode,
    weight: g.weight,
    opinions: g.opinions
  };
}

/** Every strict definition, one per definition id (the id of its formal). */
export async function loadStrictDefinitions(explorerUri = DEFAULT_EXPLORER_API) {
  const ops = await loadOpinions(TYPE.STRICT_DEFINITION, undefined, explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseStrictDefinitionContent(op.content, op.objectText) : undefined }));
  return groupByKey(items, (it) => (isBlake2bId(it.op.objectText) && !(it.op.content && !it.parsed) ? it.op.objectText : undefined))
    .filter((g) => g.best)
    .map(definitionEntity);
}

/** One strict definition by its id (a search by R5, not a box id). */
export async function loadStrictDefinition(definitionId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isBlake2bId(definitionId)) return null;
  const ops = await loadOpinions(TYPE.STRICT_DEFINITION, definitionId, explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseStrictDefinitionContent(op.content, definitionId) : undefined }));
  const g = groupByKey(items, (it) => (it.op.content && !it.parsed ? undefined : definitionId)).find((x) => x.best);
  return g ? definitionEntity(g) : null;
}

/**
 * The trust frameworks of a network definition (R5 = the definition id). With the
 * definition, a framework whose action names are not the actions of the formal is dropped.
 */
export async function loadTrustFrameworks(definitionId, explorerUri = DEFAULT_EXPLORER_API, { definition } = {}) {
  if (!isBlake2bId(definitionId)) return [];
  const network = definition?.content?.kind === 'network' ? parseNetworkFormal(definition.content.formal) : undefined;
  const ops = await loadOpinions(TYPE.TRUST_FRAMEWORK, definitionId, explorerUri);
  return ops
    .map((op) => {
      const c = op.content ? parseTrustFrameworkContent(op.content, network) : undefined;
      if (!c) return undefined;
      return {
        boxId: op.boxId,
        id: contentIdOf(op),
        profileId: op.tokenId,
        definitionId,
        actions: c.actions.map((a) => ({ name: a.name, trust: numValue(a.trust), access: numValue(a.access) })),
        positive: op.positive,
        amount: op.amount,
        mode: op.mode
      };
    })
    .filter(Boolean);
}

// ── Service info (metadata + data) ──────────────────────────────────────────
//
// Both are opinions about a service id (R5 = the ASCII bytes of `<type>:<digest>`).

/**
 * Service data: R9 is the bytes of a serialized celaut.Service fragment (protobuf), or
 * its digest in mode id. The registry has no protobuf reader yet, so the content is kept
 * as hex (`contentHex`) and its fields are not decoded here.
 */
export async function loadServiceData(serviceId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isServiceId(serviceId)) return [];
  const ops = await loadOpinions(TYPE.SERVICE_DATA, serviceId, explorerUri);
  return ops.map((op) => ({
    boxId: op.boxId,
    profileId: op.tokenId,
    serviceId,
    mode: op.mode,
    contentDigest: op.contentDigest,
    contentHex: op.content ? bytesToHex(op.content) : undefined,
    positive: op.positive,
    amount: op.amount
  }));
}

/** Service metadata: {description, name, tags} for a person. */
export async function loadServiceMetadata(serviceId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isServiceId(serviceId)) return [];
  const ops = await loadOpinions(TYPE.SERVICE_METADATA, serviceId, explorerUri);
  return ops
    .map((op) => {
      const c = op.content ? parseServiceMetadataContent(op.content) : undefined;
      if (op.content && !c) return undefined;
      return {
        boxId: op.boxId,
        profileId: op.tokenId,
        serviceId,
        mode: op.mode,
        contentDigest: op.contentDigest,
        content: c ? { name: c.name, description: c.description, tags: c.tags } : undefined,
        name: c?.name,
        description: c?.description,
        tags: c?.tags,
        positive: op.positive,
        amount: op.amount
      };
    })
    .filter(Boolean);
}

// ── Publish plans (single source of truth for what goes on chain) ─────────
//
// Each builder maps an entity input to the parts of one opinion box:
//   { type, r4, object: Uint8Array, content: Uint8Array, r9: Uint8Array,
//     mode: 'inline' | 'id', positive, locked, id? }
// The content is serialized exactly (canonicalJson for the JSON types). If the box
// would hold more than 4096 bytes, mode is 'id' and r9 is the digest of the content;
// the publisher must then make the content bytes available by that digest (for
// example in a source-application FILE_SOURCE box). The web app (`ergoProvider.ts`)
// and the MCP publish tools (`mcp/publish.mjs`) both use them.

/** About the bytes of a box without R5 and R9: ErgoTree, value, one token, R4, R6, R7, R8. */
const BOX_OVERHEAD = REPUTATION_ERGO_TREE.length / 2 + 160;

/** 'inline' if the box fits in 4096 bytes, else 'id'. */
export function selectMode(object, content) {
  const size = BOX_OVERHEAD + object.length + content.length + 6;
  return size <= MAX_BOX_BYTES && content.length <= MAX_R9_BYTES ? 'inline' : 'id';
}

function plan(type, object, content, { positive = true, locked = true, mode } = {}) {
  const m = mode ?? selectMode(object, content);
  if (m !== 'inline' && m !== 'id') throw new Error(`mode must be inline or id (got ${m})`);
  return {
    type,
    r4: r4Of(type),
    object,
    content,
    r9: m === 'id' ? blake2b256(content) : content,
    mode: m,
    positive: Boolean(positive),
    locked: Boolean(locked),
    contentDigest: blake2bHex(content)
  };
}

const need = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const sourceOf = (v) => {
  if (v === undefined || v === null || v === '') return null;
  need(isId(v), `source must be an id <type>:<digest> (got ${v})`);
  return v;
};
const needServiceId = (v) =>
  need(isServiceId(v), `serviceId must be a service id <type>:<digest>, with the hash type (got ${v})`);

/** objective: R5 = the id of the formal; the formal must not be empty. */
export function buildObjectiveOpinion(input, opts) {
  need(typeof input.formal === 'string' && input.formal.length > 0, 'An objective needs a formal that is not empty: its id is the id of the formal.');
  const ext = [...new Set(input.extends ?? [])];
  ext.forEach((e) => need(isBlake2bId(e), `extends: each item must be an objective id (got ${e})`));
  ext.sort(compareBytes);
  const id = objectiveIdOf(input.formal);
  const content = canonicalJson({
    domain: input.domain ?? '',
    extends: ext,
    formal: input.formal,
    name: String(input.name ?? ''),
    prose: String(input.prose ?? ''),
    source: sourceOf(input.source),
    tags: (input.tags ?? []).map(String)
  });
  return { ...plan(TYPE.OBJECTIVE, utf8Bytes(id), content, opts), id };
}

/** objective-benchmark: R5 = the objective id; the benchmark id is the id of the content. */
export function buildBenchmarkOpinion(input, opts) {
  need(isBlake2bId(input.objectiveId), `objectiveId must be an objective id (got ${input.objectiveId})`);
  const content = canonicalJson({
    case_descriptors: (input.caseDescriptors ?? []).map((d) => ({ description: String(d.description ?? ''), name: String(d.name ?? '') })),
    description: String(input.description ?? ''),
    name: String(input.name ?? ''),
    objective: input.objectiveId,
    performance_metrics: (input.performanceMetrics ?? []).map((m) => ({
      description: String(m.description ?? ''),
      higher_is_better: Boolean(m.higherIsBetter ?? m.higher_is_better ?? true),
      name: String(m.name ?? '')
    })),
    source: sourceOf(input.source)
  });
  return { ...plan(TYPE.BENCHMARK, utf8Bytes(input.objectiveId), content, opts), id: idOfBytes(content) };
}

/** benchmark-result: R5 = the benchmark id; the result id is the id of the content. */
export function buildResultOpinion(input, opts) {
  need(isBlake2bId(input.benchmarkId), `benchmarkId must be a benchmark id (got ${input.benchmarkId})`);
  needServiceId(input.serviceId);
  const ts = input.timestamp ?? Math.floor(Date.now() / 1000);
  need(Number.isSafeInteger(ts) && ts >= 0, 'timestamp must be an integer of unix seconds');
  const nums = (arr, what) =>
    (arr ?? []).map((n) => {
      need(typeof n === 'number' && Number.isFinite(n), `${what}: each value must be a finite number`);
      return n;
    });
  const content = canonicalJson({
    data: (input.data ?? []).map((c) => ({
      case_meta: nums(c.caseMeta ?? c.case_meta, 'caseMeta'),
      metrics_values: nums(c.metricsValues ?? c.metrics_values, 'metricsValues')
    })),
    notes: String(input.notes ?? ''),
    service: input.serviceId,
    source: sourceOf(input.source),
    timestamp: ts
  });
  return { ...plan(TYPE.RESULT, utf8Bytes(input.benchmarkId), content, opts), id: idOfBytes(content) };
}

/**
 * Coverage: with `benchmarkId`, a benchmark-runner opinion (the service runs that
 * benchmark); else an objective-coverage opinion (the service solves the objective).
 * The content is the service id text.
 */
export function buildCoverageOpinion(input, opts) {
  needServiceId(input.serviceId);
  if (input.benchmarkId) {
    need(isBlake2bId(input.benchmarkId), `benchmarkId must be a benchmark id (got ${input.benchmarkId})`);
    need(isBlake2bId(input.serviceId), 'A benchmark runner names the service by its blake2b-256 id (the formal fixes hash.type).');
    return plan(TYPE.RUNNER, utf8Bytes(input.benchmarkId), utf8Bytes(input.serviceId), opts);
  }
  need(isBlake2bId(input.objectiveId), `objectiveId must be an objective id (got ${input.objectiveId})`);
  return plan(TYPE.COVERAGE, utf8Bytes(input.objectiveId), utf8Bytes(input.serviceId), opts);
}

/** strict-definition: R5 = the id of the member formal (a string). */
export function buildStrictDefinitionOpinion(input, opts) {
  const c = input.content ?? input;
  const formal = typeof c.formal === 'string' ? c.formal : undefined;
  need(formal && formal.length > 0, 'A strict definition needs a formal string that is not empty.');
  const content = canonicalJson({ formal, kind: c.kind, prose: String(c.prose ?? ''), tag: c.tag });
  const id = definitionIdOf(formal);
  need(parseStrictDefinitionContent(content, id), 'The strict definition is not valid: check kind, tag (<kind>:<slug>) and, for kind network, the formal.');
  return { ...plan(TYPE.STRICT_DEFINITION, utf8Bytes(id), content, opts), id };
}

/** dependency-trust-framework: R5 = the id of the network definition. */
export function buildTrustFrameworkOpinion(input, opts) {
  need(isBlake2bId(input.definitionId), `definitionId must be a strict definition id (got ${input.definitionId})`);
  const actions = (input.actions ?? input.content?.actions ?? []).map((a) => ({
    access: Number(a.access),
    name: String(a.name),
    trust: Number(a.trust)
  }));
  const content = canonicalJson({ actions });
  const network = input.networkFormal ? parseNetworkFormal(input.networkFormal) : undefined;
  need(parseTrustFrameworkContent(content, network), 'The trust framework is not valid: one item per action of the network, access 1 or 2, trust 1, 2 or 3.');
  return { ...plan(TYPE.TRUST_FRAMEWORK, utf8Bytes(input.definitionId), content, opts), id: idOfBytes(content) };
}

/**
 * service-data: the content is the bytes of a serialized celaut.Service fragment
 * (protobuf). The caller gives them as hex (`contentHex`), for example from nodo.
 */
export function buildServiceDataOpinion(input, opts) {
  needServiceId(input.serviceId);
  const bytes = input.content instanceof Uint8Array ? input.content : hexToBytes(input.contentHex ?? '');
  need(bytes && bytes.length > 0, 'service-data needs contentHex: the bytes of a serialized celaut.Service fragment, in base 16.');
  return plan(TYPE.SERVICE_DATA, utf8Bytes(input.serviceId), bytes, opts);
}

/** service-metadata: {description, name, tags}. */
export function buildServiceMetadataOpinion(input, opts) {
  needServiceId(input.serviceId);
  const c = input.content ?? input;
  const content = canonicalJson({
    description: String(c.description ?? ''),
    name: String(c.name ?? ''),
    tags: (c.tags ?? []).map(String)
  });
  return plan(TYPE.SERVICE_METADATA, utf8Bytes(input.serviceId), content, opts);
}

/**
 * A generic opinion, for example a dispute (positive = false) with the same object and
 * content as another opinion. `object` and `content` are text (UTF-8) or hex with `hex: true`.
 */
export function buildGenericOpinion({ type, object, content, hex: isHex = false, positive = false, locked = true, mode }) {
  need(OPINION_TYPES[type], `Unknown opinion type: ${type}`);
  const toBytes = (v, what) => {
    const b = isHex ? hexToBytes(String(v ?? '')) : utf8Bytes(v ?? '');
    need(b, `${what} is not base 16`);
    return b;
  };
  return plan(type, toBytes(object, 'object'), toBytes(content, 'content'), { positive, locked, mode });
}
