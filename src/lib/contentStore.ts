/**
 * The ContentStore of the registry, on source-application.
 *
 * A content in mode id has only its blake2b-256 digest in R9. The bytes come from the
 * file-source opinions of that digest (source-application). The registry has no hosting of
 * its own: the publisher puts the bytes at a link and gives the link.
 *
 *  - Read: `readStore.resolve(digest)` gives the bytes of the first link whose bytes have the
 *    digest. The core (registry/core.mjs) checks the digest again.
 *  - Write: when the publisher gives a link (`ContentSourceOffer`), `offerFileSource` publishes
 *    a file-source of the content with that link, after the opinion. The opinion itself does
 *    not wait for it.
 *
 * A benchmark and a result are always in mode id. An objective is in mode id when its
 * content has more than 2048 bytes.
 */

import { createFileSourceContentStore, publishFileSource, type ReputationProof } from 'source-application';
import { NO_CONTENT_STORE } from './registry/opinionTx.mjs';
import type { ContentSourceOffer } from './types';

/** The store that reads the contents in mode id. */
export function createReadStore(explorerUri: string) {
  return createFileSourceContentStore({ explorerUri });
}

/**
 * The store that the opinion writer gets. The writer only needs to know that a content
 * goes in mode id: the file-source is a separate opinion of the publisher (`offerFileSource`).
 */
export const writeStore = NO_CONTENT_STORE;

/**
 * Publish a file-source of `content` with the link of the publisher. Call it after the
 * opinion is published.
 *
 * The file-source is an opinion of the proof in `offer.proof`. If it is the proof that
 * paid the opinion, its reserve box is spent by the opinion: wait for the opinion to be
 * confirmed, or use another proof.
 *
 * @returns The id of the transaction of the file-source.
 */
export async function offerFileSource(content: Uint8Array, offer: ContentSourceOffer, explorerUri: string): Promise<string> {
  return publishFileSource(content, offer.link, offer.proof as ReputationProof, explorerUri, { manifest: offer.manifest });
}
