import { describe, it, expect } from 'vitest';
import { layoutOf, scoreOf, sniffImageType, readImageFile, imageDataUrl, MAX_IMAGE_BYTES, rankComments, seededRandom, layoutNamed } from './landing';
import { mockDb } from './mockDb';
import {
  HASH_TYPE,
  buildArtifactOpinion,
  parseArtifactContent,
  objectiveIdOf,
  objectOfId,
  utf8Bytes,
  utf8Text,
  bytesToHex
} from './registry/core.mjs';
import type { ObjectiveArtifact, ArtifactRole } from './types';

const OBJ = objectiveIdOf('f=1');
const file = (c: string) => `${HASH_TYPE}:${c.repeat(64)}`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const input = { objectiveId: OBJ, title: 'T', description: '', role: 'cover' as ArtifactRole, mediaType: 'image/png', fileId: file('a') };

type Vote = [profileId: string, amount: number, positive: boolean, reputation: number];
const artifact = (id: string, role: ArtifactRole, votes: Vote[], fileId = file(id)): ObjectiveArtifact => ({
  id, role, fileId, objectiveId: OBJ, title: id, description: '', mediaType: 'image/png',
  positiveAmount: votes.filter((v) => v[2]).reduce((s, v) => s + v[1], 0),
  negativeAmount: votes.filter((v) => !v[2]).reduce((s, v) => s + v[1], 0),
  opinions: votes.map(([profileId, amount, positive, reputation], j) => ({ boxId: `${j}`, profileId, amount, positive, reputation }))
});

describe('the artifact opinion', () => {
  it('has the objective as object and a canonical content that reads back', () => {
    const plan = buildArtifactOpinion(input);
    expect(bytesToHex(plan.object)).toBe(bytesToHex(objectOfId(OBJ)));
    expect(utf8Text(plan.content)).toBe(`{"description":"","file":"${file('a').replace(':', '')}","media_type":"image/png","role":"cover","title":"T"}`);
    expect(parseArtifactContent(plan.content)).toEqual({ title: 'T', description: '', role: 'cover', mediaType: 'image/png', fileId: file('a') });
  });

  it('refuses an input that breaks the form', () => {
    expect(() => buildArtifactOpinion({ ...input, title: '' })).toThrow();
    expect(() => buildArtifactOpinion({ ...input, role: 'banner' })).toThrow();
    expect(() => buildArtifactOpinion({ ...input, mediaType: 'text/html' })).toThrow();
    expect(() => buildArtifactOpinion({ ...input, fileId: 'ab:cd' })).toThrow();
    expect(parseArtifactContent(utf8Bytes('{"title":"T"}'))).toBeUndefined();
  });
});

describe('the layout of the page', () => {
  it('puts reputation before token amount, and counts a profile one time', () => {
    const cheap = artifact('a', 'cover', [['x', 1000, true, 0]]);
    const backed = artifact('b', 'cover', [['y', 1, true, 10], ['y', 1, true, 10]]);
    expect(scoreOf(backed).score).toBe(10);
    const layout = layoutOf([cheap, backed]);
    expect(layout.cover?.id).toBe('b');
    expect(layout.gallery.map((a) => a.id)).toEqual(['a']);
  });

  it('hides an image that the reputation or the amount is against', () => {
    const layout = layoutOf([
      artifact('a', 'logo', [['x', 100, true, 1], ['y', 1, false, 5]]),
      artifact('b', 'logo', [['x', 1, true, 0], ['y', 1, false, 0]])
    ]);
    expect(layout.logo).toBeUndefined();
    expect(layout.hidden.map((a) => a.id)).toEqual(['b', 'a']);
  });

  it('shows one file in one place', () => {
    const layout = layoutOf([artifact('a', 'cover', [['x', 2, true, 0]], file('f')), artifact('b', 'gallery', [['x', 1, true, 0]], file('f'))]);
    expect([layout.cover?.id, layout.gallery, layout.hidden]).toEqual(['a', [], []]);
  });
});

describe('image files', () => {
  it('knows the accepted types by their bytes', () => {
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(utf8Bytes('<?xml version="1.0"?><svg xmlns="x"/>'))).toBe('image/svg+xml');
    expect(sniffImageType(utf8Bytes('<html><body></body></html>'))).toBeUndefined();
    expect(() => readImageFile(new Uint8Array(MAX_IMAGE_BYTES + 1))).toThrow();
    expect(() => readImageFile(utf8Bytes('hello'))).toThrow();
  });

  it('gives a data URL only for bytes of the media type', () => {
    expect(imageDataUrl(PNG, 'image/png')).toMatch(/^data:image\/png;base64,/);
    expect(imageDataUrl(PNG, 'image/jpeg')).toBeUndefined();
  });
});

describe('demo mode', () => {
  it('lists the image and the opinions against it, and gives its bytes', async () => {
    const { fileId } = readImageFile(PNG);
    await mockDb.createObjectiveArtifact({ ...input, fileId, bytes: PNG, positive: true });
    await mockDb.createObjectiveArtifact({ ...input, fileId, positive: false });
    const [found] = await mockDb.loadObjectiveArtifacts(OBJ);
    expect(found).toMatchObject({ fileId, positiveAmount: 1, negativeAmount: 1 });
    expect(await mockDb.loadArtifactBytes(fileId)).toEqual(PNG);

    // The objectives of the demo data have short ids.
    await mockDb.createObjectiveArtifact({ ...input, objectiveId: 'demo-001', fileId, positive: true });
    expect(await mockDb.loadObjectiveArtifacts('demo-001')).toHaveLength(1);
  });
});

describe('the texts and the layout', () => {
  const comment = (id: string, reputation: number, extra = {}) => ({
    id, reputation, profileId: id, text: id, positive: true, timestamp: 1, isSpam: false, ...extra
  });

  it('shows only comments with burned ERG, the most reputation first', () => {
    const found = rankComments([comment('low', 1), comment('none', 0), comment('spam', 99, { isSpam: true }), comment('high', 5)]);
    expect(found.map((c) => c.id)).toEqual(['high', 'low']);
  });

  it('gives the same numbers for one seed, and others for another', () => {
    const take = (seed: string) => Array.from({ length: 4 }, seededRandom(seed));
    expect(take(OBJ)).toEqual(take(OBJ));
    expect(take(OBJ)).not.toEqual(take(`${OBJ}x`));
    expect(take(OBJ).every((n) => n >= 0 && n < 1)).toBe(true);
  });

  it('takes the magazine for an unknown layout', () => {
    expect(layoutNamed('story')).toBe('story');
    expect(layoutNamed('nope')).toBe('magazine');
  });
});
