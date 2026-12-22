<script lang="ts">
  /** LayoutStory — chapters, with the comments of each image in its margin. */
  import ArtifactCard from './ArtifactCard.svelte';
  import CommentQuote from './CommentQuote.svelte';
  import type { ObjectiveArtifact, PageComment } from '$lib/types';

  export let images: ObjectiveArtifact[];
  export let quotes: PageComment[];
  export let urls: Record<string, string | null>;
  export let comments: Record<string, PageComment[]>;
  export let submitting = false;
  export let onAnswer: (artifact: ObjectiveArtifact, positive: boolean) => unknown;
  export let onAddSource: (fileId: string) => void;
  export let onRetry: (artifact: ObjectiveArtifact) => void;
  export let onDiscuss: (artifact: ObjectiveArtifact) => void;

  const CHAPTERS = [
    ['landing-images', 'How it looks'],
    ['landing-discussion', 'Discussion'],
    ['landing-solutions', 'Who solves it']
  ];
  // Buttons and not anchor links: the address of the page does not change.
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
</script>

<div class="story">
  <nav aria-label="Chapters">
    <ol>
      {#each CHAPTERS as [id, name]}<li><button type="button" on:click={() => go(id)}>{name}</button></li>{/each}
    </ol>
  </nav>
  <div class="chapters">
    <div id="landing-images" class="images">
      {#each images as image (image.id)}
        <div class="chapter">
          <ArtifactCard
          artifact={image} {submitting} url={urls[image.fileId]} comments={comments[image.id]?.length ?? 0} natural
          {onAnswer} {onDiscuss} onAddSource={() => onAddSource(image.fileId)} onRetry={() => onRetry(image)}
        />
          <aside>
            {#each (comments[image.id] ?? []).slice(0, 3) as comment (comment.id)}
              <div class="margin"><CommentQuote {comment} /></div>
            {/each}
            <button type="button" class="join" on:click={() => onDiscuss(image)}>
              {comments[image.id]?.length ? 'Join the thread' : 'Start a thread'}
            </button>
          </aside>
        </div>
      {/each}
    </div>
    <div id="landing-discussion" class="discussion">
      {#each quotes as comment, i (comment.id)}
        <div class:right={i % 2 === 1}><CommentQuote {comment} large /></div>
      {/each}
    </div>
  </div>
</div>

<style>
  .story { display: grid; grid-template-columns: 9rem minmax(0, 1fr); gap: 2rem; align-items: start; }
  nav { position: sticky; top: 6rem; }
  nav button { padding: 0.45rem 0 0.45rem 0.75rem; border-left: 3px solid hsl(var(--border)); font-size: 13px; text-align: left; width: 100%; cursor: pointer; }
  nav button:hover, nav button:focus-visible { border-color: hsl(var(--primary)); font-weight: 700; }
  .chapters, .images, .discussion { display: flex; flex-direction: column; min-width: 0; }
  .chapters { gap: 4rem; }
  .images { gap: 3.5rem; }
  .discussion { gap: 2rem; }
  .discussion > div { width: min(36rem, 100%); }
  .discussion > div.right { align-self: flex-end; }
  .chapter { display: grid; grid-template-columns: minmax(0, 1fr) 17rem; gap: 1.5rem; align-items: start; }
  aside { display: flex; flex-direction: column; gap: 0.6rem; }
  .margin { padding: 0.8rem 0.9rem; border: 1px solid hsl(var(--border)); border-radius: 0.75rem; background: hsl(var(--card) / 0.8); }
  .join { align-self: flex-start; font-size: 12px; font-weight: 700; text-decoration: underline; cursor: pointer; }
  @media (max-width: 900px) {
    .story, .chapter { grid-template-columns: minmax(0, 1fr); }
    nav { display: none; }
  }
</style>
