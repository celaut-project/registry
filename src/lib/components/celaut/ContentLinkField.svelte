<script lang="ts">
  /**
   * Optional link for the file-source of a content in mode id (source-application). The bytes
   * of the content are at the link; a reader accepts them only if their digest is R9.
   */
  export let id = 'content-link';
  export let link = '';
  export let manifest = false;
  export let label = 'Link to the content (optional)';
</script>

<div class="content-link">
  <label class="form-label" for={id}>{label}</label>
  <input
    {id}
    class="form-input"
    bind:value={link}
    placeholder="https://host/file"
    autocomplete="off"
  />
  <label class="content-link-manifest">
    <input type="checkbox" bind:checked={manifest} />
    The link gives a list with one URI on each line
  </label>
  <p class="form-hint">
    This content is in mode id: only its digest goes on chain. With a link, a file-source opinion
    is published after the opinion, so that readers can get the bytes. If you use the same
    profile for both, wait until the opinion is confirmed.
  </p>
</div>

<style lang="postcss">
  .content-link { display: flex; flex-direction: column; gap: 0.35rem; }
  .content-link-manifest { display: flex; align-items: center; gap: 0.4rem; font-size: 0.8rem; opacity: 0.85; }
  .form-label { @apply text-sm font-semibold text-foreground; font-family: var(--font-heading); }
  .form-input {
    @apply w-full px-4 py-2.5 rounded-lg text-sm transition-all duration-200;
    background: hsl(var(--muted) / 0.3);
    border: 1px solid hsl(var(--border));
    color: hsl(var(--foreground));
  }
  .form-input:focus {
    @apply outline-none;
    background: hsl(var(--background));
    border-color: hsl(var(--foreground) / 0.3);
  }
  .form-hint { font-size: 0.75rem; opacity: 0.7; margin: 0; }
</style>
