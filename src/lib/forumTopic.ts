/**
 * The ids of the forum topics of the registry (forum-application).
 *
 * The id of a topic is Hash.type then Hash.value of the thing that people talk about, in
 * base 16 (`topicIdFromBytes`). The registry already has this id for each thing:
 *
 *  - an objective: the id of its formal;
 *  - a benchmark or a result: the id of its content;
 *  - a service: its id.
 *
 * So the topic of a thing is its id with no colon. A relation between two objectives has the
 * topic of the two objects (32 bytes each) in the order of their bytes (`topicIdFromPair`):
 * it does not depend on the order of the arguments, or on any block height.
 */

import { topicIdFromPair } from 'forum-application';
import { idToHex, objectOfId } from './registry/core.mjs';

/** The topic of a thing from its id `<Hash.type>:<Hash.value>`. */
export function topicOfId(id: string): string {
  return idToHex(id);
}

/** The topic of the relation between two objectives (the ids of their formals). */
export function relationTopicOfObjectives(a: string, b: string): string {
  return topicIdFromPair(objectOfId(a), objectOfId(b));
}
