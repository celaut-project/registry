/**
 * The offer of a file-source from the fields of a form: a link, a manifest flag and the proof of
 * the publisher. The offer is optional: with no link there is no offer.
 */
import type { ContentSourceOffer } from './types';

export class ContentLinkError extends Error {}

/** True if the text is an URI with a scheme (RFC 3986), for example `https://host/file`. */
export function looksLikeUri(text: string): boolean {
  return /^[A-Za-z][A-Za-z0-9+.-]*:[^\s]+$/.test(text);
}

/**
 * @returns undefined if `link` is empty.
 * @throws ContentLinkError if the link is not an URI, or if there is no proof to publish with.
 */
export function contentSourceOf(link: string, manifest: boolean, proof: unknown): ContentSourceOffer | undefined {
  const trimmed = link.trim();
  if (!trimmed) return undefined;
  if (!looksLikeUri(trimmed)) throw new ContentLinkError('The link of the content must be an URI with a scheme, for example https://host/file.');
  if (!proof) throw new ContentLinkError('Create a reputation profile first: the link is published with it.');
  return { link: trimmed, manifest: manifest || undefined, proof };
}
