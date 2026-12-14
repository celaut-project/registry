/**
 * The generated map of opinion types is the digest of the copied formals, and the
 * copied files are the files of nodo (when a nodo checkout is next to this repo).
 * This follows nodo tests/test_src_holds_no_descriptor_bytes.py: no R4 is typed by hand.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { blake2b256, hex } from '@fleet-sdk/crypto';
import {
  collect,
  render,
  OUTPUT,
  OPINION_TYPES_DIR,
  PROTOCOL_FILE,
  NODO_DESCRIPTORS,
  OPINION_TYPE_CLASS_ID
} from '../../../scripts/opinion-types.mjs';
import { parseDescriptorFile, formalValue, formalId } from './descriptorFile.mjs';
import {
  HASH_TYPE,
  OPINION_TYPES,
  REPUTATION_TREE_HASH,
  REPUTATION_ERGO_TREE
} from './opinionTypes.generated.mjs';

const files = readdirSync(OPINION_TYPES_DIR).filter((f) => f.endsWith('.descriptor'));

describe('opinion types', () => {
  it('the hash type is blake2b-256 (the digest of the empty input)', () => {
    expect(HASH_TYPE).toBe(hex.encode(blake2b256(new Uint8Array())));
  });

  it('the generated module is current', () => {
    expect(readFileSync(OUTPUT, 'utf8')).toBe(render(collect()));
  });

  it('each R4 is the blake2b-256 of the formal of its copied file', () => {
    expect(Object.keys(OPINION_TYPES).sort()).toEqual(files.map((f) => f.replace(/\.descriptor$/, '')).sort());
    for (const f of files) {
      const { formal } = parseDescriptorFile(readFileSync(join(OPINION_TYPES_DIR, f)));
      const name = formalValue(formal, 'name');
      const digest = hex.encode(blake2b256(formal));
      expect(OPINION_TYPES[name].r4Hex).toBe(digest);
      expect(OPINION_TYPES[name].id).toBe(`${HASH_TYPE}:${digest}`);
      expect(formalValue(formal, 'class')).toBe(OPINION_TYPE_CLASS_ID);
    }
  });

  it('the R4 are all different', () => {
    const r4s = Object.values(OPINION_TYPES).map((t) => t.r4Hex);
    expect(new Set(r4s).size).toBe(r4s.length);
  });

  it('the template hash is the one nodo pins (tests/test_node_reputation.py)', () => {
    expect(REPUTATION_TREE_HASH).toBe('e94a322a97a2fccbe0a159d42614f57419e0e1a281c780b2c6abd242e6f9e512');
    expect(REPUTATION_ERGO_TREE).toMatch(/^19/);
  });

  it.skipIf(!existsSync(NODO_DESCRIPTORS))('the protocol file has the bytes of the nodo file', () => {
    const nodoProtocol = join(NODO_DESCRIPTORS, 'contracts', 'reputation', 'ergo-reputation-proof.descriptor');
    expect(readFileSync(PROTOCOL_FILE).equals(readFileSync(nodoProtocol))).toBe(true);
  });

  it.skipIf(!existsSync(NODO_DESCRIPTORS))('the class id is the id of the nodo class descriptor opinion-type', () => {
    const { formal } = parseDescriptorFile(readFileSync(join(NODO_DESCRIPTORS, 'classes', 'opinion-type.descriptor')));
    expect(formalId(formal)).toBe(OPINION_TYPE_CLASS_ID);
  });
});

// ── Every cited id names a descriptor ───────────────────────────────────────────

const ID_RE = /[0-9a-f]{64}:[0-9a-f]{64}/g;
const REPUTATION_SYSTEM_DESCRIPTORS = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'node_modules',
  'sigma-reputation-system',
  'dist',
  'descriptors'
);

/** The ids of every .descriptor file under a directory (recursive). */
function idsOfTree(dir) {
  const ids = new Set();
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.descriptor')) ids.add(formalId(parseDescriptorFile(readFileSync(p)).formal));
    }
  };
  walk(dir);
  return ids;
}

/**
 * The ids of the descriptors of nodo, from the generated table of INDEX.md. The formal
 * of a document is its whole file, and some are many megabytes, so the test does not
 * hash them. nodo tests keep the table current.
 */
function idsOfNodo() {
  const index = readFileSync(join(NODO_DESCRIPTORS, 'INDEX.md'), 'utf8');
  const table = index.slice(index.indexOf('<!-- BEGIN GENERATED'), index.indexOf('<!-- END GENERATED'));
  return new Set([...table.matchAll(/\|\s*`(0e[0-9a-f]{62}:[0-9a-f]{64})`\s*\|?\s*$/gm)].map((m) => m[1]));
}

const citedBy = (file) => [...new Set(readFileSync(file, 'utf8').match(ID_RE) ?? [])];

describe('cited ids', () => {
  const own = new Set(Object.values(OPINION_TYPES).map((t) => t.id));

  it('each id that a type cites is a type of this registry, a descriptor of sigma-reputation-system or a descriptor of nodo', () => {
    expect(existsSync(REPUTATION_SYSTEM_DESCRIPTORS)).toBe(true);
    const known = new Set([...own, ...idsOfTree(REPUTATION_SYSTEM_DESCRIPTORS)]);
    // Without a nodo checkout, the ids of nodo cannot be resolved here.
    const nodo = existsSync(NODO_DESCRIPTORS) ? idsOfNodo() : undefined;
    const unresolved = [];
    for (const f of files) {
      for (const id of citedBy(join(OPINION_TYPES_DIR, f))) {
        if (!known.has(id) && nodo && !nodo.has(id)) unresolved.push(`${f}: ${id}`);
      }
    }
    expect(unresolved).toEqual([]);
  });

  it('every type cites only ids with the hash type blake2b-256', () => {
    for (const f of files) {
      for (const id of citedBy(join(OPINION_TYPES_DIR, f))) expect(id.startsWith(`${HASH_TYPE}:`)).toBe(true);
    }
  });

  it('the protocol file cites only descriptors of nodo', () => {
    if (!existsSync(NODO_DESCRIPTORS)) return;
    const nodo = idsOfNodo();
    expect(nodo.size).toBeGreaterThan(100);
    for (const id of citedBy(PROTOCOL_FILE)) expect(nodo.has(id)).toBe(true);
  });
});
