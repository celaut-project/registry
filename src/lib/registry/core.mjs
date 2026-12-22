// @ts-nocheck — plain-ESM runtime module shared by the Vite app and the Node
// MCP server; it mirrors the shapes documented in src/lib/types, but is not
// itself TypeScript-checked (it must run untranspiled under bare Node).
/**
 * Celaut Registry — framework-agnostic data core.
 *
 * This is the SINGLE source of truth of the registry for the layout of the
 * reputation proof (nodo contract/descriptors/contracts/reputation/
 * ergo-reputation-proof.descriptor; the constants of the contract come from sigma-reputation-system):
 *
 *   token 0  the proof token; its amount is the weight of the opinion
 *   R4       the 32 bytes of the blake2b-256 digest of the formal of the opinion
 *            type (no Type NFT, no data input)
 *   R5       the object bytes, exactly as the formal of the type gives them
 *   R6       (locked, (object_digest, content_digest)): a Boolean and a pair of Booleans
 *   R7       the propositionBytes of the owner
 *   R8       polarity (true = positive)
 *   R9       the content (id = false) or the blake2b-256 digest of the content (id = true)
 *
 * The opinion types are the descriptor files in descriptors/opinion_types/ (kept in
 * this repository; a node does not need them). Their R4 and the ErgoTree come from
 * `opinionTypes.generated.mjs` (scripts/opinion-types.mjs). No R4 is typed by hand.
 *
 * Each content is written and read as the formal of its type says:
 *
 *   - a JSON content is the canonical form of RFC 8785, and a reader refuses a content
 *     that is not exactly that form (`canonicalize`, `parseCanonicalJson`);
 *   - bytes inside a JSON content are in base 16 (digits 0-9 and letters a-f);
 *   - an id of a Service or of a file is Hash.type then Hash.value (the two have the
 *     same length), in bytes in R5 and in R9, and in base 16 inside a JSON content;
 *   - a number of a content is an integer from -(2^53-1) to 2^53-1.
 *
 * In the code of the application an id is the text `<Hash.type>:<Hash.value>` in base 16
 * (the form of rule 6.3 of nodo). The functions `idToBytes` and `idFromBytes` convert
 * it to the bytes of the formal. The id of an objective, of a network and of a
 * benchmark has the hash blake2b-256 and its digest is the object (32 bytes).
 *
 * It is plain ESM with no Svelte/Vite/`sigma-reputation-system` dependency, so it loads
 * unchanged in the Vite web app, the MCP server (`mcp/*.mjs`) and plain Node.
 */
import { SColl, SByte, SBool, SPair, decode } from '@fleet-sdk/serializer';
import { blake2b256, hex } from '@fleet-sdk/crypto';
import {
  HASH_TYPE,
  OPINION_TYPES,
} from './opinionTypes.generated.mjs';
// The contract comes from the library: the registry keeps no copy of the protocol file.
import {
  ergo_tree as REPUTATION_ERGO_TREE,
  ergo_tree_hash as REPUTATION_TREE_HASH,
  protocol_id as REPUTATION_PROTOCOL_ID
} from 'sigma-reputation-system/node';

export { HASH_TYPE, OPINION_TYPES, REPUTATION_ERGO_TREE, REPUTATION_TREE_HASH, REPUTATION_PROTOCOL_ID };

// ── Opinion types ───────────────────────────────────────────────────────────

/** The names of the registry opinion types (the line name of each formal). */
export const TYPE = Object.freeze({
  OBJECTIVE: 'objective',
  BENCHMARK: 'objective-benchmark',
  RESULT: 'benchmark-result',
  COVERAGE: 'objective-coverage',
  RUNNER: 'benchmark-runner',
  NETWORK_DEFINITION: 'network-definition',
  TRUST_FRAMEWORK: 'dependency-trust-framework',
  SERVICE_DATA: 'service-data',
  SERVICE_METADATA: 'service-metadata',
  DESCRIPTOR_SYNONYM: 'descriptor-synonym',
  DESCRIPTOR_SUBSET: 'descriptor-subset',
  ARTIFACT: 'objective-artifact'
});

/** The types whose object is a pair of descriptor ids: a claim about two formals. */
export const CLAIM_TYPES = Object.freeze([TYPE.DESCRIPTOR_SYNONYM, TYPE.DESCRIPTOR_SUBSET]);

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
/**
 * The most bytes of content that stay in R9 when the mode is `auto`: the same value as
 * MAX_INLINE_CONTENT_BYTES of sigma-reputation-system (a test checks it). A larger content goes in
 * mode id.
 */
export const MAX_INLINE_CONTENT_BYTES = 2048;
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

/** True for base 16 as a content gives it: the digits 0-9 and the letters a-f, two for each byte. */
export const isHex = (v) => typeof v === 'string' && /^(?:[0-9a-f]{2})*$/.test(v);

export const blake2bHex = (bytes) => hex.encode(blake2b256(bytes));

/** The id `<type>:<digest>` (rule 6.3) of bytes, with blake2b-256. */
export const idOfBytes = (bytes) => `${HASH_TYPE}:${blake2bHex(bytes)}`;

/**
 * An id `<Hash.type>:<Hash.value>`: base 16 with a digit pair for each byte, and the two parts have the
 * same length (a rule of Hash in celaut.proto).
 */
export function isId(v) {
  if (typeof v !== 'string') return false;
  const m = /^((?:[0-9a-f]{2})+):((?:[0-9a-f]{2})+)$/.exec(v);
  return m !== null && m[1].length === m[2].length;
}
const BLAKE2B_ID_RE = new RegExp(`^${HASH_TYPE}:[0-9a-f]{64}$`);

/** True for an id `<blake2b type>:<blake2b digest>`. */
export const isBlake2bId = (v) => typeof v === 'string' && BLAKE2B_ID_RE.test(v);
/** True for a service id: an id with any hash (rule 6.4). */
export const isServiceId = isId;

/** The bytes Hash.type then Hash.value of an id. */
export function idToBytes(id) {
  if (!isId(id)) throw new Error(`Not an id <Hash.type>:<Hash.value> (got ${id})`);
  return hex.decode(id.replace(':', ''));
}

/** The id of the bytes Hash.type then Hash.value, or undefined if they are not that form. */
export function idFromBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 2 || bytes.length % 2 !== 0) return undefined;
  const h = bytesToHex(bytes);
  return `${h.slice(0, h.length / 2)}:${h.slice(h.length / 2)}`;
}

/** The id Hash.type then Hash.value in base 16 with no colon (the form inside a JSON content). */
export function idToHex(id) {
  idToBytes(id);
  return id.replace(':', '');
}

/** The id of a text in base 16 (Hash.type then Hash.value), or undefined. */
export function idFromHex(text) {
  if (!isHex(text) || text.length === 0) return undefined;
  const id = `${text.slice(0, text.length / 2)}:${text.slice(text.length / 2)}`;
  return isId(id) ? id : undefined;
}

/** The 32 bytes of the digest of a blake2b-256 id: the object of an opinion about it. */
export function objectOfId(id) {
  if (!isBlake2bId(id)) throw new Error(`Not an id with blake2b-256 (got ${id})`);
  return hex.decode(id.slice(HASH_TYPE.length + 1));
}

/** The blake2b-256 id of the 32 bytes of an object. */
export const idOfObject = (object) => `${HASH_TYPE}:${bytesToHex(object)}`;

/** The objective id: the id of the UTF-8 bytes of the formal of the objective. */
export const objectiveIdOf = (formal) => idOfBytes(utf8Bytes(formal));

/**
 * The id of an opinion (the concept opinion-id of sigma-reputation-system): the blake2b-256 digest of its
 * content. A test checks that `opinionId` of the library gives the same bytes.
 */
export const opinionIdOf = (content) => idOfBytes(content);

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
// ── Canonical JSON (RFC 8785) ────────────────────────────────────────────────

/**
 * The text of a JSON value in the canonical form of RFC 8785 (section 3.2): no white space, the
 * members of each object in the order of the UTF-16 code units of their names, the strings and
 * the numbers as ECMAScript writes them (`JSON.stringify`, the form that the RFC takes from it).
 * It accepts null, Boolean, string, finite number, JsonNumber, array and plain object (a member
 * whose value is `undefined` is not written).
 */
export function canonicalize(value) {
  if (value === null) return 'null';
  if (isNum(value)) return canonicalize(value.value);
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'string':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new Error('canonicalize: a number must be finite');
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
      const names = Object.keys(value).filter((k) => value[k] !== undefined).sort();
      return `{${names.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
    }
    default:
      throw new Error(`canonicalize: cannot write a value of the type ${typeof value}`);
  }
}

/**
 * The bytes of the canonical form of a value (UTF-8). The writer of every JSON type uses it, so
 * one content gives one byte string, and one id.
 */
export const canonicalJson = (value) => utf8Bytes(canonicalize(value));

/**
 * The JSON value of bytes that are exactly its canonical form, or undefined. A reader refuses a
 * content with another form: white space, a member out of order, an escape that the canonical
 * form does not use, a number that is not in the form of ECMAScript, a member two times, or a
 * lone surrogate.
 */
export function parseCanonicalJson(bytes) {
  const text = bytes ? utf8Text(bytes) : undefined;
  if (text === undefined) return undefined;
  try {
    const value = parseStrictJson(text);
    // Compare the bytes: a decoder removes a byte order mark that the content must not have.
    const canon = utf8Bytes(canonicalize(value));
    return canon.length === bytes.length && canon.every((b, j) => b === bytes[j]) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The content bytes as a JSON object in the canonical form, or undefined. */
function jsonObjectOf(bytes) {
  const v = parseCanonicalJson(bytes);
  return v && typeof v === 'object' && !Array.isArray(v) && !isNum(v) ? v : undefined;
}

const hasExactly = (obj, names) => {
  const keys = Object.keys(obj).sort();
  const want = [...names].sort();
  return keys.length === want.length && keys.every((k, j) => k === want[j]);
};
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !isNum(v);
const isStr = (v) => typeof v === 'string';
const isStrArray = (v) => Array.isArray(v) && v.every(isStr);
/** An integer from -(2^53-1) to 2^53-1 (a content has only canonical numbers, so no float is here). */
const isSafeInt = (v) => isNum(v) && Number.isSafeInteger(v.value);
const numValue = (v) => (isNum(v) ? v.value : NaN);

const compareBytes = (a, b) => {
  const x = utf8Bytes(a);
  const y = utf8Bytes(b);
  for (let j = 0; j < Math.min(x.length, y.length); j++) if (x[j] !== y[j]) return x[j] - y[j];
  return x.length - y.length;
};
/** True if the strings are in strict order by their bytes: sorted, with no item two times. */
const isSortedUnique = (list) => list.every((s, j) => j === 0 || compareBytes(list[j - 1], s) < 0);
/** The list sorted by the bytes of its strings, with no repeat. */
const sortedUnique = (list) => [...new Set(list)].sort(compareBytes);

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

/**
 * R6 as [locked, objectDigest, contentDigest]: the value is (locked, (object_digest, content_digest)).
 * A single Boolean, or a pair of Booleans (the older contracts), gives undefined.
 */
function readR6(reg) {
  if (reg === undefined || reg === null) return undefined;
  const c = registerConstant(reg);
  if (c) {
    if (c.type.toString() !== '(SBool, (SBool, SBool))') return undefined;
    return [Boolean(c.data[0]), Boolean(c.data[1][0]), Boolean(c.data[1][1])];
  }
  if (reg.sigmaType && !/^\(SBoolean,\s*\(SBoolean,\s*SBoolean\)\)$/.test(reg.sigmaType)) return undefined;
  const m = /^[([]\s*(true|false)\s*,\s*[([]\s*(true|false)\s*,\s*(true|false)\s*[)\]]\s*[)\]]$/.exec(String(reg.renderedValue ?? ''));
  return m ? [m[1] === 'true', m[2] === 'true', m[3] === 'true'] : undefined;
}

/**
 * The registers of an opinion box, in serialized form, for a Fleet OutputBuilder.
 * R6 is (locked, (object_digest, content_digest)). R5 is the object, so object_digest is false
 * unless the caller gives `objectDigest` and `object` is the digest of the object.
 */
export function opinionRegisters({ r4, object, locked, mode, ownerPropositionBytes, positive, r9, objectDigest = false }) {
  return {
    R4: SColl(SByte, hexToBytes(r4)).toHex(),
    R5: SColl(SByte, object).toHex(),
    R6: SPair(SBool(Boolean(locked)), SPair(SBool(Boolean(objectDigest)), SBool(mode === 'id'))).toHex(),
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
 *   - R6 is not (locked, (object_digest, content_digest)) of Booleans;
 *   - R5 is in mode digest: the registry knows an opinion by its object, and the digest does not give it;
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
  const r6 = readR6(regs.R6);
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
  const [locked, objectDigest, idMode] = r6;
  if (objectDigest) return undefined;
  if (idMode && r9.length !== 32) return undefined;
  return {
    boxId: box.boxId,
    type,
    r4Hex,
    tokenId,
    amount: Number(amount),
    object: r5,
    objectHex: bytesToHex(r5),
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
 * The opinions of one type (and one object, if given: its bytes), parsed and with their content
 * resolved. The boxes that parseOpinionBox skips, and boxes of another type, are not in it.
 */
export async function loadOpinions(typeName, objectBytes, explorerUri = DEFAULT_EXPLORER_API, { limit = 100 } = {}) {
  const objectHex = objectBytes === undefined ? undefined : bytesToHex(objectBytes);
  const boxes = await collectBoxes(r4Of(typeName), objectBytes, limit, explorerUri);
  const ops = [];
  for (const box of boxes) {
    const op = parseOpinionBox(box);
    if (!op || op.type !== typeName) continue;
    if (objectHex !== undefined && op.objectHex !== objectHex) continue;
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
//
// Each parser gives the content in the form that the application uses (ids as text
// `<Hash.type>:<Hash.value>`, numbers as JavaScript numbers), or undefined if the bytes are not
// exactly the content that the formal gives. `objectHex` is R5 in base 16: when it is given,
// the parser also checks the rule that ties the content to the object.

/** objective: the digest of content.formal gives the object. */
export function parseObjectiveContent(bytes, objectHex) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['domain', 'extends', 'formal', 'name', 'prose', 'source', 'tags'])) return undefined;
  if (!isStr(c.domain) || !isStr(c.name) || !isStr(c.prose) || !isStrArray(c.tags) || !isSortedUnique(c.tags)) return undefined;
  if (!isStr(c.formal) || c.formal.length === 0) return undefined;
  if (!isStrArray(c.extends) || !c.extends.every((h) => isHex(h) && h.length === 64) || !isSortedUnique(c.extends)) return undefined;
  const source = c.source === null ? null : idFromHex(c.source);
  if (source === undefined) return undefined;
  if (objectHex !== undefined && blake2bHex(utf8Bytes(c.formal)) !== objectHex) return undefined;
  return {
    domain: c.domain,
    extends: c.extends.map((h) => `${HASH_TYPE}:${h}`),
    formal: c.formal,
    name: c.name,
    prose: c.prose,
    source,
    tags: c.tags
  };
}

/** objective-benchmark: the member objective is the object. */
export function parseBenchmarkContent(bytes, objectHex) {
  const c = jsonObjectOf(bytes);
  const members = ['case_descriptors', 'description', 'name', 'objective', 'performance_metrics', 'source'];
  if (!c || !hasExactly(c, members)) return undefined;
  if (!isStr(c.description) || !isStr(c.name)) return undefined;
  if (!isStr(c.objective) || !isHex(c.objective) || c.objective.length !== 64) return undefined;
  const source = c.source === null ? null : idFromHex(c.source);
  if (source === undefined) return undefined;
  if (objectHex !== undefined && c.objective !== objectHex) return undefined;
  const caseOk = (d) => isObj(d) && hasExactly(d, ['description', 'name', 'unit']) && [d.description, d.name, d.unit].every(isStr);
  const metricOk = (m) =>
    isObj(m) &&
    hasExactly(m, ['description', 'higher_is_better', 'name', 'unit']) &&
    [m.description, m.name, m.unit].every(isStr) &&
    typeof m.higher_is_better === 'boolean';
  if (!Array.isArray(c.case_descriptors) || !c.case_descriptors.every(caseOk)) return undefined;
  if (!Array.isArray(c.performance_metrics) || !c.performance_metrics.every(metricOk)) return undefined;
  return {
    caseDescriptors: c.case_descriptors.map((d) => ({ name: d.name, description: d.description, unit: d.unit })),
    description: c.description,
    name: c.name,
    objectiveId: `${HASH_TYPE}:${c.objective}`,
    performanceMetrics: c.performance_metrics.map((m) => ({
      name: m.name,
      description: m.description,
      unit: m.unit,
      higherIsBetter: m.higher_is_better
    })),
    source
  };
}

/**
 * benchmark-result: the member benchmark is the object. With the benchmark (its case descriptors and
 * metrics), a case whose lengths do not match is dropped.
 */
export function parseResultContent(bytes, objectHex, benchmark) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['benchmark', 'data', 'notes', 'service', 'source', 'timestamp'])) return undefined;
  if (!isStr(c.benchmark) || !isHex(c.benchmark) || c.benchmark.length !== 64) return undefined;
  if (objectHex !== undefined && c.benchmark !== objectHex) return undefined;
  const service = isStr(c.service) ? idFromHex(c.service) : undefined;
  const source = c.source === null ? null : idFromHex(c.source);
  if (!isStr(c.notes) || service === undefined || source === undefined) return undefined;
  if (!isSafeInt(c.timestamp) || c.timestamp.value < 0) return undefined;
  if (!Array.isArray(c.data)) return undefined;
  const intArray = (a) => Array.isArray(a) && a.every(isSafeInt);
  const caseOk = (d) => isObj(d) && hasExactly(d, ['case_meta', 'metrics_values']) && intArray(d.case_meta) && intArray(d.metrics_values);
  if (!c.data.every(caseOk)) return undefined;
  const cases = c.data.map((d) => ({ caseMeta: d.case_meta.map(numValue), metricsValues: d.metrics_values.map(numValue) }));
  const kept = benchmark
    ? cases.filter(
        (d) =>
          d.caseMeta.length === (benchmark.caseDescriptors?.length ?? 0) &&
          d.metricsValues.length === (benchmark.performanceMetrics?.length ?? 0)
      )
    : cases;
  return {
    benchmarkId: `${HASH_TYPE}:${c.benchmark}`,
    data: kept,
    notes: c.notes,
    serviceId: service,
    source,
    timestamp: c.timestamp.value
  };
}

/** objective-coverage and benchmark-runner: the content is Hash.type then Hash.value of one Service, no other byte. */
export function parseServiceIdContent(bytes) {
  return idFromBytes(bytes);
}

/** The formal of a network (a JSON value): {actions, peer_discovery, protocol}. */
export function parseNetworkFormal(v) {
  if (!isObj(v) || !hasExactly(v, ['actions', 'peer_discovery', 'protocol'])) return undefined;
  if (!isStr(v.peer_discovery) || !isStr(v.protocol)) return undefined;
  const a = v.actions;
  if (!isObj(a)) return undefined;
  const names = Object.keys(a);
  if (names.length === 0 || !names.every((k) => isStr(a[k]))) return undefined;
  return v;
}

/** network-definition: the canonical bytes of content.formal give the object. */
export function parseNetworkDefinitionContent(bytes, objectHex) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['formal', 'name', 'prose'])) return undefined;
  if (!isStr(c.name) || !isStr(c.prose) || !parseNetworkFormal(c.formal)) return undefined;
  if (objectHex !== undefined && blake2bHex(canonicalJson(c.formal)) !== objectHex) return undefined;
  return { formal: c.formal, name: c.name, prose: c.prose };
}

/** dependency-trust-framework. With the network formal, the names must be its actions. */
export function parseTrustFrameworkContent(bytes, networkFormal) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['actions']) || !Array.isArray(c.actions) || c.actions.length === 0) return undefined;
  const names = [];
  for (const a of c.actions) {
    if (!isObj(a) || !hasExactly(a, ['access', 'name', 'trust']) || !isStr(a.name)) return undefined;
    if (!isSafeInt(a.access) || ![1, 2].includes(a.access.value)) return undefined;
    if (!isSafeInt(a.trust) || ![1, 2, 3].includes(a.trust.value)) return undefined;
    names.push(a.name);
  }
  if (!isSortedUnique(names)) return undefined;
  if (networkFormal) {
    const want = Object.keys(networkFormal.actions);
    if (want.length !== names.length || !want.every((n) => names.includes(n))) return undefined;
  }
  return { actions: c.actions.map((a) => ({ name: a.name, trust: numValue(a.trust), access: numValue(a.access) })) };
}

/** service-metadata: {description, name, tags}. */
export function parseServiceMetadataContent(bytes) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['description', 'name', 'tags'])) return undefined;
  if (!isStr(c.description) || !isStr(c.name) || !isStrArray(c.tags) || !isSortedUnique(c.tags)) return undefined;
  return { description: c.description, name: c.name, tags: c.tags };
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

/** The id of an opinion that has 32 bytes of object: the blake2b-256 id of that object. */
const objectIdOf = (op) => (op.object.length === 32 ? idOfObject(op.object) : undefined);

/**
 * Every objective, one per objective id (the id of its formal). Many publishers can
 * publish on one objective: name and prose come from the heaviest positive opinion
 * with a valid content; `weight` is the net amount of all its opinions.
 */
export async function loadObjectives(explorerUri = DEFAULT_EXPLORER_API) {
  const ops = await loadOpinions(TYPE.OBJECTIVE, undefined, explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseObjectiveContent(op.content, op.objectHex) : undefined }));
  return groupByKey(items, (it) => (it.op.content && !it.parsed ? undefined : objectIdOf(it.op)))
    .filter((g) => g.best)
    .map(objectiveEntity);
}

/** The id of a benchmark or a result: the id of the content (the concept opinion-id; in mode id, R9). */
const contentIdOf = (op) => `${HASH_TYPE}:${op.contentDigest}`;

/** The benchmarks of an objective (R5 = its 32 bytes), one per benchmark id. */
export async function loadBenchmarks(objectiveId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isBlake2bId(objectiveId)) return [];
  const ops = await loadOpinions(TYPE.BENCHMARK, objectOfId(objectiveId), explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseBenchmarkContent(op.content, op.objectHex) : undefined }));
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
        caseDescriptors: c.caseDescriptors,
        performanceMetrics: c.performanceMetrics,
        source: c.source ?? undefined,
        mode: g.best.op.mode,
        weight: g.weight,
        opinions: g.opinions
      };
    });
}

/**
 * The results of a benchmark (R5 = the 32 bytes of its id). With `benchmark` (its case
 * descriptors and metrics), a case whose lengths do not match is dropped.
 */
export async function loadResults(benchmarkId, explorerUri = DEFAULT_EXPLORER_API, { benchmark } = {}) {
  if (!isBlake2bId(benchmarkId)) return [];
  const ops = await loadOpinions(TYPE.RESULT, objectOfId(benchmarkId), explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseResultContent(op.content, op.objectHex, benchmark) : undefined }));
  return groupByKey(items, (it) => (it.op.content && !it.parsed ? undefined : contentIdOf(it.op)))
    .filter((g) => g.best)
    .map((g) => {
      const c = g.best.parsed;
      return {
        id: g.key,
        boxId: g.best.op.boxId,
        profileId: g.best.op.tokenId,
        benchmarkId,
        serviceId: c.serviceId,
        data: c.data,
        notes: c.notes,
        timestamp: c.timestamp,
        source: c.source ?? undefined,
        mode: g.best.op.mode,
        weight: g.weight,
        opinions: g.opinions
      };
    });
}

/** Opinions whose content is a service id, grouped by service and weighed. */
async function loadServiceClaims(typeName, objectBytes, explorerUri) {
  const ops = await loadOpinions(typeName, objectBytes, explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseServiceIdContent(op.content) : undefined }));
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
 * Coverages of an objective: objective-coverage opinions (R5 = its 32 bytes),
 * one per service, plus the services of positive results of its benchmarks (indirect
 * coverages). A direct coverage wins over an indirect one of the same service.
 */
export async function loadCoverages(objectiveId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isBlake2bId(objectiveId)) return [];
  const direct = await loadServiceClaims(TYPE.COVERAGE, objectOfId(objectiveId), explorerUri);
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
 * The services that RUN a benchmark: benchmark-runner opinions (R5 = the 32 bytes of its id),
 * one per service. A service with only a result is not a runner.
 */
export async function loadBenchmarkCoverages(benchmarkId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isBlake2bId(benchmarkId)) return [];
  const runners = await loadServiceClaims(TYPE.RUNNER, objectOfId(benchmarkId), explorerUri);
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

// ── Network definitions and trust frameworks ────────────────────────────────

function networkEntity(g) {
  const c = g.best.parsed;
  return {
    id: g.key,
    boxId: g.best.op.boxId,
    profileId: g.best.op.tokenId,
    name: c.name,
    prose: c.prose,
    formal: c.formal,
    mode: g.best.op.mode,
    weight: g.weight,
    opinions: g.opinions
  };
}

/** Every network definition, one per network id (the id of the canonical bytes of its formal). */
export async function loadNetworkDefinitions(explorerUri = DEFAULT_EXPLORER_API) {
  const ops = await loadOpinions(TYPE.NETWORK_DEFINITION, undefined, explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseNetworkDefinitionContent(op.content, op.objectHex) : undefined }));
  return groupByKey(items, (it) => (it.op.content && !it.parsed ? undefined : objectIdOf(it.op)))
    .filter((g) => g.best)
    .map(networkEntity);
}

/** One network definition by its id (a search by R5, not a box id). */
export async function loadNetworkDefinition(networkId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isBlake2bId(networkId)) return null;
  const ops = await loadOpinions(TYPE.NETWORK_DEFINITION, objectOfId(networkId), explorerUri);
  const items = ops.map((op) => ({ op, parsed: op.content ? parseNetworkDefinitionContent(op.content, op.objectHex) : undefined }));
  const g = groupByKey(items, (it) => (it.op.content && !it.parsed ? undefined : networkId)).find((x) => x.best);
  return g ? networkEntity(g) : null;
}

/**
 * The trust frameworks of a network definition (R5 = the 32 bytes of its id). With the
 * definition, a framework whose action names are not the actions of the formal is dropped.
 */
export async function loadTrustFrameworks(networkId, explorerUri = DEFAULT_EXPLORER_API, { definition } = {}) {
  if (!isBlake2bId(networkId)) return [];
  const network = definition?.formal ? parseNetworkFormal(definition.formal) : undefined;
  const ops = await loadOpinions(TYPE.TRUST_FRAMEWORK, objectOfId(networkId), explorerUri);
  return ops
    .map((op) => {
      const c = op.content ? parseTrustFrameworkContent(op.content, network) : undefined;
      if (!c) return undefined;
      return {
        boxId: op.boxId,
        id: contentIdOf(op),
        profileId: op.tokenId,
        networkId,
        actions: c.actions,
        positive: op.positive,
        amount: op.amount,
        mode: op.mode
      };
    })
    .filter(Boolean);
}

// ── Artifacts of an objective ───────────────────────────────────────────────

export const ARTIFACT_ROLES = Object.freeze(['cover', 'logo', 'gallery']);
export const ARTIFACT_MEDIA_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);

/** The content of an objective-artifact opinion, or undefined if it breaks the form of its type. */
export function parseArtifactContent(bytes) {
  const c = jsonObjectOf(bytes);
  if (!c || !hasExactly(c, ['description', 'file', 'media_type', 'role', 'title'])) return undefined;
  if (!isStr(c.description) || !isStr(c.title) || c.title === '') return undefined;
  if (!ARTIFACT_ROLES.includes(c.role) || !ARTIFACT_MEDIA_TYPES.includes(c.media_type)) return undefined;
  const fileId = isStr(c.file) ? idFromHex(c.file) : undefined;
  if (!fileId || !isBlake2bId(fileId)) return undefined;
  return { title: c.title, description: c.description, role: c.role, mediaType: c.media_type, fileId };
}

/** The artifacts of parsed objective-artifact opinions of one objective, one per content. */
export function groupArtifacts(ops, objectiveId) {
  const artifacts = new Map();
  for (const op of ops) {
    const c = op.content ? parseArtifactContent(op.content) : undefined;
    if (!c) continue;
    const id = contentIdOf(op);
    let artifact = artifacts.get(id);
    if (!artifact) {
      artifact = { id, objectiveId, ...c, positiveAmount: 0, negativeAmount: 0, opinions: [] };
      artifacts.set(id, artifact);
    }
    artifact[op.positive ? 'positiveAmount' : 'negativeAmount'] += op.amount;
    artifact.opinions.push(opinionRef(op));
  }
  return [...artifacts.values()];
}

/**
 * The artifacts of an objective, with positive and negative opinions. The registry does not
 * decide which ones to show (see `src/lib/landing.ts` for the choice of the web app).
 */
export async function loadObjectiveArtifacts(objectiveId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isBlake2bId(objectiveId)) return [];
  return groupArtifacts(await loadOpinions(TYPE.ARTIFACT, objectOfId(objectiveId), explorerUri), objectiveId);
}

// ── Claims about descriptors (synonym and subset) ───────────────────────────
//
// R5 is the text `<id>,<id>`: two ids of formals with the same hash type. For a synonym the
// ids are sorted by their bytes; for a subset the first id is the subset and the second is the
// whole. The rules are the ones of the descriptor files and of the reader of nodo
// (offchain_proof.claim_object, descriptor_claims.parse_derivation).

/** The most boxes of one type that a search of claims reads (MAX_BOXES of nodo). */
export const MAX_CLAIM_BOXES = 20_000;

const CLAIM_ID = '[0-9a-f]{64}:[0-9a-f]{64}';
const CLAIM_ID_RE = new RegExp(`^${CLAIM_ID}$`);
const FROM_LINE_RE = new RegExp(`^from=(${CLAIM_ID})$`);
const PAIR_LINE_RE = new RegExp(`^(${CLAIM_ID})=(${CLAIM_ID})$`);

/** True for an id that a claim can name: `<type>:<digest>`, 64 base 16 digits in each part. */
export const isClaimId = (v) => typeof v === 'string' && CLAIM_ID_RE.test(v);

const hashTypeOf = (id) => id.slice(0, id.indexOf(':'));

/** Why the pair breaks the rule of the object of a claim type, or undefined if it does not. */
function claimPairFault(type, first, second) {
  if (!CLAIM_TYPES.includes(type)) return `${type} is not a type of claim`;
  for (const id of [first, second]) {
    if (!isClaimId(id)) return `not an id <type>:<digest> with 64 lowercase base 16 digits in each part (got ${id})`;
  }
  if (first === second) return 'the two ids must be different';
  if (hashTypeOf(first) !== hashTypeOf(second)) return 'the two ids must have the same hash type';
  if (type === TYPE.DESCRIPTOR_SYNONYM && first > second) return 'the ids of a synonym must be sorted by their bytes';
  return undefined;
}

/** The two ids of the object (R5) of a claim, or undefined if the bytes break the rule. */
export function parseClaimObject(object, type) {
  const text = object ? utf8Text(object) : undefined;
  const parts = text?.split(',');
  if (parts?.length !== 2 || claimPairFault(type, parts[0], parts[1])) return undefined;
  return { firstId: parts[0], secondId: parts[1] };
}

/**
 * The derivation `{from, pairs: [{old, new}]}` of the content of a synonym between `firstId`
 * and `secondId`, or undefined if the bytes are not a derivation of this pair. It checks the
 * form only: to check the claim itself, a reader needs the two formals.
 */
export function parseClaimDerivation(content, { firstId, secondId }) {
  const text = content ? utf8Text(content) : undefined;
  if (text === undefined) return undefined;
  const [head, ...lines] = text.split('\n');
  const from = FROM_LINE_RE.exec(head)?.[1];
  if (from !== firstId && from !== secondId) return undefined;
  const pairs = [];
  for (const [j, line] of lines.entries()) {
    const m = PAIR_LINE_RE.exec(line);
    // The lines are sorted by their bytes, with no line two times.
    if (!m || (j > 0 && !(lines[j - 1] < line))) return undefined;
    if (hashTypeOf(m[1]) !== hashTypeOf(from) || hashTypeOf(m[2]) !== hashTypeOf(from)) return undefined;
    pairs.push({ old: m[1], new: m[2] });
  }
  if (new Set(pairs.map((p) => p.old)).size !== pairs.length) return undefined;
  return { from, pairs };
}

/**
 * The claims about descriptors: all of them, or those that name `formalId` in one of the two
 * positions. The Explorer matches R5 only as a whole, and a reader knows one id of the pair, so
 * the search is by type (R4) and the filter by id is here.
 *
 * One item per (type, firstId, secondId). Positive and negative opinions are both kept:
 * `weight` is the positive amount minus the negative amount, and a claim with only negative
 * opinions is in the list. The registry does not decide which claims to trust.
 */
export async function loadDescriptorClaims(formalId, explorerUri = DEFAULT_EXPLORER_API, { limit = MAX_CLAIM_BOXES } = {}) {
  if (formalId !== undefined && !isClaimId(formalId)) return [];
  const lists = await Promise.all(CLAIM_TYPES.map((type) => loadOpinions(type, undefined, explorerUri, { limit })));
  return groupClaims(lists.flat(), formalId);
}

/** The claims of parsed opinions of the claim types (see `loadDescriptorClaims`). */
export function groupClaims(ops, formalId) {
  const claims = new Map();
  for (const op of ops) {
    const pair = parseClaimObject(op.object, op.type);
    if (!pair || (formalId !== undefined && pair.firstId !== formalId && pair.secondId !== formalId)) continue;
    const key = `${op.type} ${op.objectHex}`;
    let claim = claims.get(key);
    if (!claim) {
      claim = { type: op.type, ...pair, weight: 0, positiveAmount: 0, negativeAmount: 0, opinions: [] };
      claims.set(key, claim);
    }
    claim.weight += signedWeight(op);
    claim[op.positive ? 'positiveAmount' : 'negativeAmount'] += op.amount;
    const derivation = op.type === TYPE.DESCRIPTOR_SYNONYM ? parseClaimDerivation(op.content, pair) : undefined;
    claim.opinions.push({
      ...opinionRef(op),
      contentDigest: op.contentDigest,
      ...(op.content ? { contentHex: bytesToHex(op.content) } : {}),
      ...(derivation ? { derivation } : {})
    });
  }
  return [...claims.values()];
}

// ── Service info (metadata + data) ──────────────────────────────────────────
//
// Both are opinions about a service id (R5 = Hash.type then Hash.value).

/**
 * Service data: R9 is the bytes of a serialized celaut.Service fragment (protobuf), or
 * its digest in mode id. The registry has no protobuf reader yet, so the content is kept
 * as hex (`contentHex`) and its fields are not decoded here.
 */
export async function loadServiceData(serviceId, explorerUri = DEFAULT_EXPLORER_API) {
  if (!isServiceId(serviceId)) return [];
  const ops = await loadOpinions(TYPE.SERVICE_DATA, idToBytes(serviceId), explorerUri);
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
  const ops = await loadOpinions(TYPE.SERVICE_METADATA, idToBytes(serviceId), explorerUri);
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
//     contentMode: 'inline' | 'id' | 'auto', mode: 'inline' | 'id', positive, locked, id? }
// The content is serialized exactly as its formal says (canonicalJson for the JSON types).
// `contentMode` is what the writer asks of the library (sigma-reputation-system create_opinion);
// `mode` is the mode that results: with `auto`, a content of more than 2048 bytes goes in
// mode id, and R9 is its digest. In mode id the publisher must make the content bytes available
// by that digest (the web app offers a file-source, see src/lib/contentStore.ts). The web app
// (`ergoProvider.ts`) and the MCP publish tools (`mcp/publish.mjs`) both use these builders.
//
// A benchmark and a result are always in mode id: other opinions name them by their id (the
// digest of the content), and in mode id this id is R9, so a search finds them directly.

/**
 * The mode that results from a mode that the writer asks for: `id`, or `inline`, or `auto`
 * (mode id if the content is more than MAX_INLINE_CONTENT_BYTES bytes).
 */
export function selectMode(content, contentMode = 'auto') {
  if (contentMode === 'id') return 'id';
  if (contentMode === 'inline') return 'inline';
  return content.length > MAX_INLINE_CONTENT_BYTES ? 'id' : 'inline';
}

function plan(type, object, content, { positive = true, locked = true, mode = 'auto' } = {}) {
  if (!['inline', 'id', 'auto'].includes(mode)) throw new Error(`mode must be inline, id or auto (got ${mode})`);
  if (mode === 'inline' && content.length > MAX_INLINE_CONTENT_BYTES * 1.5) {
    throw new Error(`The content has ${content.length} bytes: it does not fit in a box in mode inline. Use mode id.`);
  }
  const resolved = selectMode(content, mode);
  return {
    type,
    r4: r4Of(type),
    object,
    content,
    r9: resolved === 'id' ? blake2b256(content) : content,
    contentMode: mode,
    mode: resolved,
    positive: Boolean(positive),
    locked: Boolean(locked),
    contentDigest: blake2bHex(content)
  };
}

const need = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
/** A benchmark and a result are always in mode id: a writer cannot ask for mode inline. */
const alwaysId = (opts, what) => {
  need(!opts?.mode || opts.mode === 'id' || opts.mode === 'auto', `${what} is always in mode id (got mode ${opts?.mode}).`);
  return { ...opts, mode: 'id' };
};
/** `source`: null, or an id (Hash.type then Hash.value, with any hash) as base 16 in a content. */
const sourceOf = (v) => {
  if (v === undefined || v === null || v === '') return null;
  need(isId(v), `source must be an id <type>:<digest> (got ${v})`);
  return idToHex(v);
};
const needServiceId = (v) =>
  need(isServiceId(v), `serviceId must be a service id <type>:<digest>, with the hash type (got ${v})`);
const needUnit = (item, what) =>
  need(typeof item.unit === 'string' && item.unit.length > 0, `${what} "${item.name}" needs a unit (a text, for example "microsecond").`);

/** objective: R5 = the digest of the formal; the formal must not be empty. */
export function buildObjectiveOpinion(input, opts) {
  need(typeof input.formal === 'string' && input.formal.length > 0, 'An objective needs a formal that is not empty: its id is the id of the formal.');
  const extendsHex = sortedUnique((input.extends ?? []).map((e) => {
    need(isBlake2bId(e), `extends: each item must be an objective id (got ${e})`);
    return bytesToHex(objectOfId(e));
  }));
  const id = objectiveIdOf(input.formal);
  const content = canonicalJson({
    domain: input.domain ?? '',
    extends: extendsHex,
    formal: input.formal,
    name: String(input.name ?? ''),
    prose: String(input.prose ?? ''),
    source: sourceOf(input.source),
    tags: sortedUnique((input.tags ?? []).map(String))
  });
  return { ...plan(TYPE.OBJECTIVE, objectOfId(id), content, opts), id };
}

/** objective-benchmark: R5 = the digest of the objective; the benchmark id is the id of the content. */
export function buildBenchmarkOpinion(input, opts) {
  need(isBlake2bId(input.objectiveId), `objectiveId must be an objective id (got ${input.objectiveId})`);
  const cases = (input.caseDescriptors ?? []).map((d) => {
    needUnit(d, 'The case');
    return { description: String(d.description ?? ''), name: String(d.name ?? ''), unit: d.unit };
  });
  const metrics = (input.performanceMetrics ?? []).map((m) => {
    needUnit(m, 'The metric');
    return {
      description: String(m.description ?? ''),
      higher_is_better: Boolean(m.higherIsBetter ?? m.higher_is_better ?? true),
      name: String(m.name ?? ''),
      unit: m.unit
    };
  });
  const object = objectOfId(input.objectiveId);
  const content = canonicalJson({
    case_descriptors: cases,
    description: String(input.description ?? ''),
    name: String(input.name ?? ''),
    objective: bytesToHex(object),
    performance_metrics: metrics,
    source: sourceOf(input.source)
  });
  return { ...plan(TYPE.BENCHMARK, object, content, alwaysId(opts, 'A benchmark')), id: opinionIdOf(content) };
}

/** benchmark-result: R5 = the digest of the benchmark id; the result id is the id of the content. */
export function buildResultOpinion(input, opts) {
  need(isBlake2bId(input.benchmarkId), `benchmarkId must be a benchmark id (got ${input.benchmarkId})`);
  needServiceId(input.serviceId);
  const ts = input.timestamp ?? Math.floor(Date.now() / 1000);
  need(Number.isSafeInteger(ts) && ts >= 0, 'timestamp must be an integer of unix seconds');
  const ints = (arr, what) =>
    (arr ?? []).map((n) => {
      need(Number.isSafeInteger(n), `${what}: each value must be an integer from -(2^53-1) to 2^53-1, in the unit of the benchmark (got ${n})`);
      return n;
    });
  const object = objectOfId(input.benchmarkId);
  const content = canonicalJson({
    benchmark: bytesToHex(object),
    data: (input.data ?? []).map((c) => ({
      case_meta: ints(c.caseMeta ?? c.case_meta, 'caseMeta'),
      metrics_values: ints(c.metricsValues ?? c.metrics_values, 'metricsValues')
    })),
    notes: String(input.notes ?? ''),
    service: idToHex(input.serviceId),
    source: sourceOf(input.source),
    timestamp: ts
  });
  return { ...plan(TYPE.RESULT, object, content, alwaysId(opts, 'A result')), id: opinionIdOf(content) };
}

/**
 * Coverage: with `benchmarkId`, a benchmark-runner opinion (the service runs that
 * benchmark); else an objective-coverage opinion (the service solves the objective).
 * The content is Hash.type then Hash.value of the service: bytes, not JSON.
 */
export function buildCoverageOpinion(input, opts) {
  needServiceId(input.serviceId);
  if (input.benchmarkId) {
    need(isBlake2bId(input.benchmarkId), `benchmarkId must be a benchmark id (got ${input.benchmarkId})`);
    return plan(TYPE.RUNNER, objectOfId(input.benchmarkId), idToBytes(input.serviceId), opts);
  }
  need(isBlake2bId(input.objectiveId), `objectiveId must be an objective id (got ${input.objectiveId})`);
  return plan(TYPE.COVERAGE, objectOfId(input.objectiveId), idToBytes(input.serviceId), opts);
}

/**
 * network-definition: R5 = the digest of the canonical bytes of the formal
 * {actions, peer_discovery, protocol}, which is a JSON object in the content.
 */
export function buildNetworkDefinitionOpinion(input, opts) {
  const c = input.content ?? input;
  need(parseNetworkFormal(c.formal), 'The formal of a network is an object {actions, peer_discovery, protocol}: actions has one name or more, and each value is a text.');
  const content = canonicalJson({ formal: c.formal, name: String(c.name ?? ''), prose: String(c.prose ?? '') });
  need(parseNetworkDefinitionContent(content), 'The network definition is not valid.');
  const object = blake2b256(canonicalJson(c.formal));
  return { ...plan(TYPE.NETWORK_DEFINITION, object, content, opts), id: idOfObject(object) };
}

/** dependency-trust-framework: R5 = the digest of the network id. */
export function buildTrustFrameworkOpinion(input, opts) {
  need(isBlake2bId(input.networkId), `networkId must be a network definition id (got ${input.networkId})`);
  const actions = (input.actions ?? input.content?.actions ?? [])
    .map((a) => ({ access: Number(a.access), name: String(a.name), trust: Number(a.trust) }))
    .sort((a, b) => compareBytes(a.name, b.name));
  const content = canonicalJson({ actions });
  const network = input.networkFormal ? parseNetworkFormal(input.networkFormal) : undefined;
  need(
    parseTrustFrameworkContent(content, network),
    'The trust framework is not valid: one item per action of the network, with no name two times, access 1 or 2, trust 1, 2 or 3.'
  );
  return { ...plan(TYPE.TRUST_FRAMEWORK, objectOfId(input.networkId), content, opts), id: opinionIdOf(content) };
}

/**
 * service-data: the content is the bytes of a serialized celaut.Service fragment
 * (protobuf). The caller gives them as bytes (`content`) or hex (`contentHex`), for example from nodo.
 */
export function buildServiceDataOpinion(input, opts) {
  needServiceId(input.serviceId);
  const bytes = input.content instanceof Uint8Array ? input.content : hexToBytes(input.contentHex ?? '');
  need(bytes && bytes.length > 0, 'service-data needs contentHex: the bytes of a serialized celaut.Service fragment, in base 16.');
  return plan(TYPE.SERVICE_DATA, idToBytes(input.serviceId), bytes, opts);
}

/** service-metadata: {description, name, tags}. */
export function buildServiceMetadataOpinion(input, opts) {
  needServiceId(input.serviceId);
  const c = input.content ?? input;
  const content = canonicalJson({
    description: String(c.description ?? ''),
    name: String(c.name ?? ''),
    tags: sortedUnique((c.tags ?? []).map(String))
  });
  return plan(TYPE.SERVICE_METADATA, idToBytes(input.serviceId), content, opts);
}

/** objective-artifact: R5 = the digest of the objective; the content names an image file by its id. */
export function buildArtifactOpinion(input, opts) {
  need(isBlake2bId(input.objectiveId), `objectiveId must be an objective id (got ${input.objectiveId})`);
  need(isBlake2bId(input.fileId), `fileId must be the id of the file with blake2b-256 (got ${input.fileId})`);
  const content = canonicalJson({
    description: String(input.description ?? ''),
    file: idToHex(input.fileId),
    media_type: input.mediaType,
    role: input.role,
    title: String(input.title ?? '')
  });
  need(
    parseArtifactContent(content),
    `The artifact is not valid: a title, a role (${ARTIFACT_ROLES.join(', ')}) and a media type (${ARTIFACT_MEDIA_TYPES.join(', ')}).`
  );
  return { ...plan(TYPE.ARTIFACT, objectOfId(input.objectiveId), content, opts), id: opinionIdOf(content) };
}

/** The content of a claim: empty, or for a synonym the lines of a derivation. */
function claimPlan(type, firstId, secondId, content, opts) {
  const fault = claimPairFault(type, firstId, secondId);
  need(!fault, `${type}: ${fault}`);
  if (content.length > 0) {
    need(type === TYPE.DESCRIPTOR_SYNONYM, `${type}: the content is empty`);
    need(
      parseClaimDerivation(content, { firstId, secondId }),
      `${type}: the content is empty or a derivation: the line from=<id> with one of the two ids, then the lines <old id>=<new id> sorted by their bytes, with one old id in one line only and the hash type of the object`
    );
  }
  return plan(type, utf8Bytes(`${firstId},${secondId}`), content, opts);
}

/**
 * descriptor-synonym: the two formal ids `ids` have one meaning (`positive: false`: they do
 * not). The writer sorts them. `derivation` is optional: `{from, pairs: [{old, new}]}`.
 */
export function buildSynonymOpinion({ ids, derivation }, opts) {
  need(Array.isArray(ids) && ids.length === 2, 'descriptor-synonym: ids must be a list of two formal ids');
  const [firstId, secondId] = [...ids].sort();
  let text = '';
  if (derivation) {
    const lines = (derivation.pairs ?? []).map((p) => `${p.old}=${p.new}`).sort();
    text = [`from=${derivation.from}`, ...lines].join('\n');
  }
  return claimPlan(TYPE.DESCRIPTOR_SYNONYM, firstId, secondId, utf8Bytes(text), opts);
}

/** descriptor-subset: the formal `subsetId` is a subset of the formal `wholeId`. The order matters. */
export function buildSubsetOpinion({ subsetId, wholeId }, opts) {
  return claimPlan(TYPE.DESCRIPTOR_SUBSET, subsetId, wholeId, new Uint8Array(), opts);
}

/**
 * A generic opinion, for example a dispute (positive = false) with the same object and
 * content as another opinion. `object` and `content` are bytes, or text (UTF-8), or base 16
 * with `hex: true`.
 */
export function buildGenericOpinion({ type, object, content, hex: isHex = false, positive = false, locked = true, mode }) {
  need(OPINION_TYPES[type], `Unknown opinion type: ${type}`);
  const toBytes = (v, what) => {
    if (v instanceof Uint8Array) return v;
    const b = isHex ? hexToBytes(String(v ?? '')) : utf8Bytes(v ?? '');
    need(b, `${what} is not base 16`);
    return b;
  };
  const opts = { positive, locked, mode };
  if (!CLAIM_TYPES.includes(type)) return plan(type, toBytes(object, 'object'), toBytes(content, 'content'), opts);
  const [firstId, secondId, ...rest] = (utf8Text(toBytes(object, 'object')) ?? '').split(',');
  need(secondId !== undefined && rest.length === 0, `${type}: the object is two ids with one comma between them`);
  return claimPlan(type, firstId, secondId, toBytes(content, 'content'), opts);
}
