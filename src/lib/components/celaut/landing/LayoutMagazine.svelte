<script lang="ts">
  /** LayoutMagazine — rows of one image and one text that change sides. */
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

  $: rows = rowsOf(seed, images, quotes);

  /** The widths come from the seed, so the rows are not all equal. */
  function rowsOf(seed: string, images: ObjectiveArtifact[], quotes: PageComment[]) {
    const random = seededRandom(seed);
    return Array.from({ length: Math.max(images.length, quotes.length) }, (_, i) => ({
      image: images[i],
      quote: quotes[i],
      wide: 6 + Math.floor(random() * 3),
      shift: Math.floor(random() * 9) - 4,
      flip: i % 2 === 1
    }));
  }
</script>

<div class="magazine">
  {#each rows as row, i (row.image?.id ?? row.quote?.id ?? i)}
    {#if row.image && row.quote}
      <div class="pair" class:flip={row.flip} style="--wide:{row.wide}fr; --rest:{12 - row.wide}fr">
        <ArtifactCard
          artifact={row.image} {submitting} url={urls[row.image.fileId]} comments={comments[row.image.id]?.length ?? 0} natural
          {onAnswer} {onDiscuss} onAddSource={() => onAddSource(row.image.fileId)} onRetry={() => onRetry(row.image)}
        />
        <CommentQuote comment={row.quote} large />
      </div>
    {:else if row.image}
      <div class="single" style="--shift:{row.shift}rem">
        <ArtifactCard
          artifact={row.image} {submitting} url={urls[row.image.fileId]} comments={comments[row.image.id]?.length ?? 0} natural
          {onAnswer} {onDiscuss} onAddSource={() => onAddSource(row.image.fileId)} onRetry={() => onRetry(row.image)}
        />
      </div>
    {:else if row.quote}
      <div class="pull" style="--shift:{row.shift}rem"><CommentQuote comment={row.quote} large /></div>
    {/if}
  {/each}
</div>

<style>
  .magazine { display: flex; flex-direction: column; gap: 4.5rem; }
  .pair { display: grid; grid-template-columns: minmax(0, var(--wide)) minmax(0, var(--rest)); gap: 3rem; align-items: center; }
  .pair.flip { grid-template-columns: minmax(0, var(--rest)) minmax(0, var(--wide)); }
  .pair.flip > :global(:first-child) { order: 2; }
  .single, .pull { width: min(42rem, 100%); margin: 0 auto; transform: translateX(var(--shift)); }
  @media (max-width: 760px) {
    .magazine { gap: 2.5rem; }
    .pair, .pair.flip { grid-template-columns: minmax(0, 1fr); gap: 1.25rem; }
    .pair.flip > :global(:first-child) { order: 0; }
    .single, .pull { transform: none; }
  }
</style>
