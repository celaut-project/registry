/**
 * The generated map of opinion types is the digest of the copied formals, and the
 * copied files are the files of nodo (when a nodo checkout is next to this repo).
 * This follows nodo tests/test_src_holds_no_descriptor_bytes.py: no R4 is typed by hand.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { blake2b256, hex } from '@fleet-sdk/crypto';
import {
  collect,
  render,
  OUTPUT,
  OPINION_TYPES_DIR,
  PROTOCOL_FILE,
  NODO_DESCRIPTORS
} from '../../../scripts/opinion-types.mjs';
import { parseDescriptorFile, formalValue } from './descriptorFile.mjs';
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
      expect(formalValue(formal, 'class')).toBe('opinion-type');
    }
  });

  it('the R4 are all different', () => {
    const r4s = Object.values(OPINION_TYPES).map((t) => t.r4Hex);
    expect(new Set(r4s).size).toBe(r4s.length);
  });

  it('the template hash is the one nodo pins (tests/test_node_reputation.py)', () => {
    expect(REPUTATION_TREE_HASH).toBe('8fdacbc178edada3f97e8c5f404a50975216828182e57b7e0e4ea55b8aaac44d');
    expect(REPUTATION_ERGO_TREE).toMatch(/^19/);
  });

  it.skipIf(!existsSync(NODO_DESCRIPTORS))('the copied files have the bytes of the nodo files', () => {
    for (const f of files) {
      const nodo = join(NODO_DESCRIPTORS, 'opinion_types', f);
      expect(existsSync(nodo), `${f} is not in nodo`).toBe(true);
      expect(readFileSync(join(OPINION_TYPES_DIR, f)).equals(readFileSync(nodo)), `${f} differs from nodo`).toBe(true);
    }
    const nodoProtocol = join(NODO_DESCRIPTORS, 'contracts', 'reputation', 'ergo-reputation-proof.descriptor');
    expect(readFileSync(PROTOCOL_FILE).equals(readFileSync(nodoProtocol))).toBe(true);
  });
});
