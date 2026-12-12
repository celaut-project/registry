import { describe, it, expect, vi } from 'vitest';

// The index of forum-application loads Svelte components and raw descriptor files. The
// tests only need the pure helpers of its forumContent module.
vi.mock('forum-application', async () => import('../../node_modules/forum-application/dist/ergo/forumContent.js'));

import { topicOfId, relationTopicOfObjectives } from './forumTopic';
import { HASH_TYPE, idOfBytes, objectiveIdOf } from './registry/core.mjs';

const A = objectiveIdOf('first');
const B = objectiveIdOf('second');

describe('forum topics', () => {
  it('the topic of a thing is Hash.type then its digest', () => {
    expect(topicOfId(A)).toBe(A.replace(':', ''));
    expect(topicOfId(A)).toHaveLength(128);
    expect(topicOfId(A).startsWith(HASH_TYPE)).toBe(true);
  });

  it('the topic of a service id with its own hash type is the id with no colon', () => {
    expect(topicOfId('aabb:ccdd')).toBe('aabbccdd');
  });

  it('the relation topic does not depend on the order, and has no block height', () => {
    expect(relationTopicOfObjectives(A, B)).toBe(relationTopicOfObjectives(B, A));
    expect(relationTopicOfObjectives(A, B)).not.toBe(relationTopicOfObjectives(A, A));
  });

  it('the relation topic is the id of the two objects in the order of their bytes', () => {
    const [lo, hi] = [A, B].map((i) => i.split(':')[1]).sort();
    expect(relationTopicOfObjectives(A, B)).toBe(idOfBytes(Uint8Array.from(Buffer.from(lo + hi, 'hex'))).replace(':', ''));
  });
});
