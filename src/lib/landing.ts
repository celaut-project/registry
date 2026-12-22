/**
 * The choices of the landing page of an objective: which images to show and where, and the
 * checks of an image file. The page is made from the opinions with fixed rules; nobody writes it.
 */
import { ARTIFACT_MEDIA_TYPES, idOfBytes } from './registry/core.mjs';
import type { ObjectiveArtifact, PageComment } from './types';

/** The largest image that the web app reads. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * The reputation behind an artifact: the ERG of the profiles for it, less the ERG of the
 * profiles against it. A profile counts one time, with the side of its net amount.
 */
export function scoreOf(artifact: ObjectiveArtifact): { score: number; net: number } {
  const profiles = new Map<string, { amount: number; reputation: number }>();
  for (const o of artifact.opinions) {
    const p = profiles.get(o.profileId) ?? { amount: 0, reputation: o.reputation ?? 0 };
    p.amount += o.positive ? o.amount : -o.amount;
    profiles.set(o.profileId, p);
  }
  let score = 0;
  for (const p of profiles.values()) score += Math.sign(p.amount) * p.reputation;
  return { score, net: artifact.positiveAmount - artifact.negativeAmount };
}

/** Shown: more reputation for it than against it; with equal reputation, more amount for it. */
export function isShown(artifact: ObjectiveArtifact): boolean {
  const { score, net } = scoreOf(artifact);
  return score > 0 || (score === 0 && net > 0);
}

/**
 * The places of the images: the best cover, the best logo and the other shown images (the
 * gallery), the best first. One file is in one place only. `hidden` holds the images that the
 * opinions do not support.
 */
export function layoutOf(artifacts: ObjectiveArtifact[]) {
  const ranked = [...artifacts].sort((a, b) => {
    const x = scoreOf(a);
    const y = scoreOf(b);
    return y.score - x.score || y.net - x.net || a.id.localeCompare(b.id);
  });
  const files = new Set<string>();
  const shown = ranked.filter((a) => isShown(a) && !files.has(a.fileId) && files.add(a.fileId));
  const cover = shown.find((a) => a.role === 'cover');
  const logo = shown.find((a) => a.role === 'logo');
  return {
    cover,
    logo,
    gallery: shown.filter((a) => a !== cover && a !== logo),
    hidden: ranked.filter((a) => !isShown(a))
  };
}

/** The media type that the first bytes show, or undefined if it is not an accepted image. */
export function sniffImageType(bytes: Uint8Array): string | undefined {
  const starts = (at: number, ...values: number[]) => values.every((v, j) => bytes[at + j] === v);
  if (starts(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  const head = new TextDecoder().decode(bytes.subarray(0, 4096)).trimStart();
  if (head.startsWith('<') && /<svg[\s>]/.test(head)) return 'image/svg+xml';
  return undefined;
}

/** The type and the id of an image file. Throws if the file is not an accepted image. */
export function readImageFile(bytes: Uint8Array): { mediaType: string; fileId: string } {
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error(`The image must have from 1 byte to ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
  }
  const mediaType = sniffImageType(bytes);
  if (!mediaType) throw new Error(`Choose an image: ${ARTIFACT_MEDIA_TYPES.join(', ')}.`);
  return { mediaType, fileId: idOfBytes(bytes) };
}

/**
 * The bytes as a `data:` URL, or undefined if they are not of the media type. A `data:` URL has
 * no origin: code inside an SVG cannot reach the page, not even if a person opens the image.
 */
export function imageDataUrl(bytes: Uint8Array, mediaType: string): string | undefined {
  if (sniffImageType(bytes) !== mediaType) return undefined;
  let binary = '';
  for (let j = 0; j < bytes.length; j += 0x8000) binary += String.fromCharCode(...bytes.subarray(j, j + 0x8000));
  return `data:${mediaType};base64,${btoa(binary)}`;
}

/** The ways to lay out the images and the texts of a page. The reader chooses one. */
export const LANDING_LAYOUTS = [
  { value: 'magazine', name: 'Magazine', summary: 'Images and texts change sides' },
  { value: 'collage', name: 'Collage', summary: 'Pieces placed as by hand' },
  { value: 'story', name: 'Story', summary: 'Comments in the margin of each image' }
] as const;
export type LandingLayout = (typeof LANDING_LAYOUTS)[number]['value'];
export const layoutNamed = (value: unknown): LandingLayout =>
  LANDING_LAYOUTS.find((l) => l.value === value)?.value ?? 'magazine';

/**
 * The comments that a page shows: only those of profiles that burned ERG, with the most
 * reputation first. Spam is not one of them.
 */
export function rankComments(comments: PageComment[]): PageComment[] {
  return comments
    .filter((c) => !c.isSpam && c.reputation > 0 && c.text.trim() !== '')
    .sort((a, b) => b.reputation - a.reputation || b.timestamp - a.timestamp);
}

/**
 * Numbers from 0 to 1 that depend only on the text of the seed (FNV-1a, then mulberry32). A
 * page with the id of its objective as seed looks made by hand, and is the same for everyone
 * and on each visit.
 */
export function seededRandom(seed: string): () => number {
  let state = 2166136261;
  for (let j = 0; j < seed.length; j++) state = Math.imul(state ^ seed.charCodeAt(j), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
