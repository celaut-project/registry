/**
 * The type tools of the MCP server: list_types, describe_opinion_types and compute_type_id.
 *
 * They read the descriptor files of the registry (descriptors/opinion_types/) and do not use
 * the network. server.mjs only maps them onto MCP tools.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPINION_TYPES } from '../src/lib/registry/core.mjs';
import { parseDescriptorFile, formalId, formalDigestHex } from '../src/lib/registry/descriptorFile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The registry opinion types: name, id, R4 and the text of each descriptor file. */
export function describeOpinionTypes() {
  return Object.entries(OPINION_TYPES).map(([name, t]) => ({
    name,
    id: t.id,
    r4: t.r4Hex,
    file: t.file,
    descriptor: readFileSync(join(ROOT, t.file), 'utf8')
  }));
}

/**
 * The opinion types of the registry in short form: name, id, R4, tags and prose. Use
 * describe_opinion_types to get the text of the file with the formal.
 */
export function listTypes() {
  return Object.entries(OPINION_TYPES).map(([name, t]) => {
    const parsed = parseDescriptorFile(readFileSync(join(ROOT, t.file), 'utf8'));
    return { name, id: t.id, r4: t.r4Hex, file: t.file, tags: parsed.tags, prose: parsed.prose };
  });
}

/**
 * The id of a type from its formal. Give `descriptor` (the text of a descriptor file) or
 * `formal` (the formal alone). The id is `<Hash.type>:<blake2b-256 of the formal>`. R4 of an
 * opinion of the type is the digest alone. `known` is the name of the registry type with
 * this id, or null.
 */
export function computeTypeId({ descriptor, formal } = {}) {
  if ((descriptor === undefined) === (formal === undefined)) {
    throw new Error('Give descriptor or formal, and not both.');
  }
  let bytes;
  if (descriptor !== undefined) {
    bytes = parseDescriptorFile(String(descriptor)).formal;
  } else {
    const text = String(formal);
    if (!text) throw new Error('The formal is empty.');
    bytes = new TextEncoder().encode(text);
  }
  const id = formalId(bytes);
  const known = Object.entries(OPINION_TYPES).find(([, t]) => t.id === id);
  return { id, r4: formalDigestHex(bytes), bytes: bytes.length, known: known ? known[0] : null };
}
