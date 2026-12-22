/** Tests for the type tools of the MCP server (mcp/types.mjs). */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { OPINION_TYPES } from '../src/lib/registry/core.mjs';
import { listTypes, computeTypeId, describeOpinionTypes } from './types.mjs';

describe('list_types', () => {
  it('lists the twelve types with their ids and R4', () => {
    const types = listTypes();
    expect(types.map((t) => t.name).sort()).toEqual(Object.keys(OPINION_TYPES).sort());
    expect(types).toHaveLength(12);
    for (const t of types) {
      expect(t.id.endsWith(t.r4)).toBe(true);
      expect(Array.isArray(t.tags)).toBe(true);
      expect(t).not.toHaveProperty('descriptor');
    }
  });
});

describe('compute_type_id', () => {
  it('gives the id of each registry descriptor, and its name', () => {
    for (const d of describeOpinionTypes()) {
      const r = computeTypeId({ descriptor: d.descriptor });
      expect(r.id).toBe(d.id);
      expect(r.r4).toBe(d.r4);
      expect(r.known).toBe(d.name);
    }
  });

  it('gives the same id for the formal alone', () => {
    const [d] = describeOpinionTypes();
    const text = readFileSync(new URL(`../${d.file}`, import.meta.url), 'utf8');
    const formal = text.slice(text.indexOf('\n=== formal\n') + '\n=== formal\n'.length, -1);
    expect(computeTypeId({ formal }).id).toBe(d.id);
  });

  it('gives known null for a new formal', () => {
    expect(computeTypeId({ formal: 'a=b' }).known).toBeNull();
  });

  it('rejects no input, both inputs and an empty formal', () => {
    expect(() => computeTypeId({})).toThrow();
    expect(() => computeTypeId({ formal: 'a', descriptor: 'b' })).toThrow();
    expect(() => computeTypeId({ formal: '' })).toThrow();
  });
});
