<script lang="ts">
  /** CommentQuote — a comment as a text of the page, with its author and reputation. */
  import { formatReputation } from '$lib/reputation';
  import type { PageComment } from '$lib/types';

  export let comment: PageComment;
  export let large = false;
</script>

<figure class:large>
  <blockquote>“{comment.text.length > 280 ? `${comment.text.slice(0, 280).trimEnd()}…` : comment.text}”</blockquote>
  <figcaption>
    <span class="side" class:against={!comment.positive}>{comment.positive ? 'For' : 'Against'}</span>
    <span class="author" title={comment.profileId}>{comment.profileId.slice(0, 8)}…{comment.profileId.slice(-4)}</span>
    <span>{formatReputation(comment.reputation)}</span>
  </figcaption>
</figure>

<style>
  figure { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
  blockquote { font-size: 0.95rem; line-height: 1.5; word-break: break-word; }
  .large blockquote { font-size: clamp(1.15rem, 2.4vw, 1.6rem); font-weight: 600; line-height: 1.4; }
  figcaption { display: flex; flex-wrap: wrap; gap: 0.6rem; font-size: 11px; color: hsl(var(--muted-foreground)); }
  .author { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .side { font-weight: 700; color: hsl(142 55% 34%); }
  .side.against { color: hsl(0 68% 50%); }
</style>
