import { describe, it, expect } from 'vitest';
import { contentSourceOf, ContentLinkError } from './contentSourceOffer';

describe('contentSourceOf', () => {
  const proof = { token_id: 'a' };
  it('gives no offer for an empty link', () => {
    expect(contentSourceOf('  ', false, proof)).toBeUndefined();
  });
  it('gives the offer with the trimmed link and the proof', () => {
    expect(contentSourceOf(' https://host/file ', false, proof)).toEqual({ link: 'https://host/file', manifest: undefined, proof });
    expect(contentSourceOf('https://host/list', true, proof)?.manifest).toBe(true);
  });
  it('refuses a text that is not an URI', () => {
    expect(() => contentSourceOf('not a link', false, proof)).toThrow(ContentLinkError);
  });
  it('refuses a link with no proof', () => {
    expect(() => contentSourceOf('https://host/file', false, null)).toThrow(ContentLinkError);
  });
});
