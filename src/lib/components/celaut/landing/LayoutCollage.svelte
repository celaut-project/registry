<script lang="ts">
  /** LayoutCollage — images and notes placed as by hand. The seed decides the places. */
  import ArtifactCard from './ArtifactCard.svelte';
  import CommentQuote from './CommentQuote.svelte';
  import type { ObjectiveArtifact, PageComment } from '$lib/types';
  import { seededRandom } from '$lib/landing';

  export let seed: string;
  export let images: ObjectiveArtifact[];
  export let quotes: PageComment[];
  export let urls: Record<string, string | null>;
  export let comments: Record<string, PageComment[]>;
  export let submitting = false;
  export let onAnswer: (artifact: ObjectiveArtifact, positive: boolean) => unknown;
  export let onAddSource: (fileId: string) => void;
  export let onRetry: (artifact: ObjectiveArtifact) => void;
  export let onDiscuss: (artifact: ObjectiveArtifact) => void;

  $: pieces = piecesOf(seed, images, quotes);

  /**
   * Images and notes, one after the other. Each takes some of the 12 columns of a grid, at a
   * place, height and angle from the seed. A grid puts no piece on top of another.
   */
  function piecesOf(seed: string, images: ObjectiveArtifact[], quotes: PageComment[]) {
    const random = seededRandom(seed);
    const list: Array<{ image?: ObjectiveArtifact; quote?: PageComment }> = [];
    for (let i = 0; i < Math.max(images.length, quotes.length); i++) {
      if (images[i]) list.push({ image: images[i] });
      if (quotes[i]) list.push({ quote: quotes[i] });
    }
    let next = 1;
    return list.map((piece) => {
      const span = piece.image ? 6 + Math.floor(random() * 2) : 4 + Math.floor(random() * 2);
      // Right of the piece before if it fits, else at the left of a new row.
      if (next + span > 13) next = 1;
      const start = Math.min(13 - span, next + Math.floor(random() * 2));
      next = start + span;
      return { ...piece, span, start, drop: random() * 4, angle: random() * 4 - 2, tone: Math.floor(random() * 3) };
    });
  }
</script>

<div class="collage">
  {#each pieces as piece (piece.image?.id ?? piece.quote?.id)}
    <div class="piece" style="--start:{piece.start}; --span:{piece.span}; --drop:{piece.drop}rem; --angle:{piece.angle}deg">
      {#if piece.image}
        {@const image = piece.image}
        <ArtifactCard
          artifact={image} {submitting} url={urls[image.fileId]} comments={comments[image.id]?.length ?? 0} natural
          {onAnswer} {onDiscuss} onAddSource={() => onAddSource(image.fileId)} onRetry={() => onRetry(image)}
        />
      {:else if piece.quote}
        <div class="note tone-{piece.tone}"><CommentQuote comment={piece.quote} /></div>
      {/if}
    </div>
  {/each}
</div>

<style>
  .collage { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 2rem 1.5rem; align-items: start; }
  .piece { grid-column: var(--start) / span var(--span); margin-top: var(--drop); transform: rotate(var(--angle)); filter: drop-shadow(0 14px 18px hsl(0 0% 0% / 0.14)); }
  .note { padding: 1.4rem; }
  .tone-0 { background: hsl(var(--primary) / 0.28); }
  .tone-1 { background: hsl(165 30% 50% / 0.18); }
  .tone-2 { background: hsl(var(--card)); }
  @media (max-width: 760px) {
    .collage { grid-template-columns: minmax(0, 1fr); }
    .piece { grid-column: auto; margin-top: 0; transform: none; }
  }
</style>
