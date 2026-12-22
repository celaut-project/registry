<script lang="ts">
  /** ArtifactCard — one image of an objective, with its opinions and the buttons to answer. */
  import type { ObjectiveArtifact } from '$lib/types';

  export let artifact: ObjectiveArtifact;
  /** The data URL; null if no source gives the image; undefined while it loads. */
  export let url: string | null | undefined;
  export let submitting = false;
  export let onAnswer: (artifact: ObjectiveArtifact, positive: boolean) => unknown;
  export let onAddSource: () => void;
  export let onRetry: () => void;
  export let onDiscuss: (artifact: ObjectiveArtifact) => void;
  export let comments = 0;
  /** True: the image has its own shape. False: all cards have one shape. */
  export let natural = false;
</script>

<figure>
  <div class="frame" class:natural={natural && url}>
    {#if url}
      <img src={url} alt={artifact.title} loading="lazy" />
    {:else if url === null}
      <div class="missing">
        <p>No source gives this image.</p>
        <button type="button" on:click={onAddSource}>Add a download link</button>
        <button type="button" on:click={onRetry}>Try again</button>
      </div>
    {:else}
      <p class="missing">Loading…</p>
    {/if}
  </div>
  <figcaption>
    <strong>{artifact.title}</strong>
    {#if artifact.description}<span>{artifact.description}</span>{/if}
    <span>{artifact.role} · for {artifact.positiveAmount} · against {artifact.negativeAmount}</span>
    <div class="actions">
      <button type="button" disabled={submitting} on:click={() => onAnswer(artifact, true)}>Support</button>
      <button type="button" disabled={submitting} on:click={() => onAnswer(artifact, false)}>Reject</button>
      <button type="button" on:click={() => onDiscuss(artifact)}>Discuss{comments ? ` (${comments})` : ''}</button>
    </div>
  </figcaption>
</figure>

<style lang="postcss">
  figure { display: flex; flex-direction: column; min-width: 0; background: hsl(var(--card) / 0.85); overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: 0.9rem; }
  .frame { aspect-ratio: 4 / 3; display: flex; align-items: center; justify-content: center; background: hsl(var(--muted) / 0.5); }
  .frame img { width: 100%; height: 100%; object-fit: contain; }
  .frame.natural { aspect-ratio: auto; }
  .frame.natural img { height: auto; max-height: 32rem; }
  .missing { display: flex; flex-direction: column; align-items: center; gap: 0.5rem; font-size: 12px; text-align: center; padding: 1rem; }
  figcaption { display: flex; flex-direction: column; gap: 0.3rem; padding: 0.85rem; font-size: 13px; word-break: break-word; }
  figcaption span { font-size: 12px; color: hsl(var(--muted-foreground)); }
  .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  button {
    padding: 0.45rem 0.95rem; border-radius: 0.6rem; font-size: 13px; font-weight: 600; cursor: pointer;
    border: 1px solid hsl(var(--border));
  }
  button:hover:not(:disabled) { border-color: hsl(var(--primary)); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
