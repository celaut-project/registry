// @ts-nocheck — plain ESM, shared by the generator script, the tests and the MCP server.
/**
 * Read a descriptor file (the format of nodo `contract/descriptors/REASON.md`).
 *
 * A descriptor file holds a `tags:` line, the prose, and the formal after the first
 * line `=== formal`. The formal is the bytes after that line, up to the end of the
 * file, without the last newline. Only the formal is the identity: its id is
 * `<hash type>:<blake2b-256 of the formal>`. This is the same rule as nodo
 * `src/utils/descriptor_file.py`.
 */
import { blake2b256, hex } from '@fleet-sdk/crypto';

const MARKER = '\n=== formal\n';

/** The type of the hash of an id: the blake2b-256 digest of the empty input (rule 6.3). */
export const HASH_TYPE = hex.encode(blake2b256(new Uint8Array()));

/** The tags, the prose and the formal bytes of the bytes of a descriptor file. */
export function parseDescriptorFile(data) {
  const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (!text.endsWith('\n')) throw new Error('the file must end with a newline');
  if (!text.startsWith('tags:')) throw new Error("the first line must start with 'tags:'");
  const at = text.indexOf(MARKER);
  if (at < 0) throw new Error("the file has no line '=== formal'");
  const head = text.slice(0, at);
  const formalText = text.slice(at + MARKER.length, -1);
  if (!formalText) throw new Error('the formal is empty');
  const [first, ...rest] = head.split('\n');
  const tags = first
    .slice('tags:'.length)
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  return {
    tags,
    prose: rest.join('\n').replace(/^\n+|\n+$/g, ''),
    formal: new TextEncoder().encode(formalText)
  };
}

/** The value of the line `key=value` of a formal, or undefined. */
export function formalValue(formal, key) {
  const text = formal instanceof Uint8Array ? new TextDecoder().decode(formal) : String(formal);
  for (const line of text.split('\n')) {
    const eq = line.indexOf('=');
    if (eq > 0 && line.slice(0, eq) === key) return line.slice(eq + 1);
  }
  return undefined;
}

/** The blake2b-256 digest of the formal, hex: the R4 of an opinion of this type. */
export function formalDigestHex(formal) {
  return hex.encode(blake2b256(formal));
}

/** The id `<type>:<digest>` of the formal. */
export function formalId(formal) {
  return `${HASH_TYPE}:${formalDigestHex(formal)}`;
}
