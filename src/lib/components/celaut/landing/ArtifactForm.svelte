<script lang="ts">
  /** ArtifactForm — add an image to an objective: choose the file and give it a place and a name. */
  import { readImageFile, imageDataUrl, MAX_IMAGE_BYTES } from '$lib/landing';
  import type { ArtifactRole, ObjectiveArtifactCreationInput } from '$lib/types';

  export let objectiveId: string;
  /** Publishes the opinion. True if it was sent. */
  export let onPublish: (input: ObjectiveArtifactCreationInput) => Promise<boolean>;
  export let submitting = false;

  const ROLES: Array<{ value: ArtifactRole; name: string; hint: string }> = [
    { value: 'cover', name: 'Cover', hint: 'Wide image at the top' },
    { value: 'logo', name: 'Logo', hint: 'Small mark next to the name' },
    { value: 'gallery', name: 'Gallery', hint: 'Design, diagram or screen' }
  ];

  let role: ArtifactRole = 'cover';
  let title = '';
  let description = '';
  let image: { bytes: Uint8Array; mediaType: string; fileId: string; url: string } | null = null;
  let fileError = '';

  async function choose(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    image = null;
    fileError = '';
    if (!file) return;
    try {
      // Do not read a file that is too large for the check.
      if (file.size > MAX_IMAGE_BYTES) throw new Error(`The image must have at most ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const read = readImageFile(bytes);
      image = { bytes, ...read, url: imageDataUrl(bytes, read.mediaType)! };
    } catch (e: any) {
      fileError = e?.message || 'This file cannot be read.';
    }
  }

  async function submit() {
    if (!image || !title.trim()) return;
    const { bytes, mediaType, fileId } = image;
    await onPublish({
      objectiveId, role, mediaType, fileId, bytes,
      title: title.trim(), description: description.trim(), positive: true
    });
  }
</script>

<form class="artifact-form" on:submit|preventDefault={submit}>
  <label class="drop" class:filled={image}>
    <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" on:change={choose} />
    {#if image}
      <img src={image.url} alt="Preview of the chosen file" />
      <span>Choose another file</span>
    {:else}
      <strong>Choose an image</strong>
      <span>PNG, JPEG, WebP or SVG, up to {MAX_IMAGE_BYTES / 1024 / 1024} MB</span>
    {/if}
  </label>

  <div class="fields">
    {#if fileError}<p class="error" role="alert">{fileError}</p>{/if}
    <fieldset>
      <legend>Place in the page</legend>
      <div class="roles">
        {#each ROLES as option}
          <label class="role">
            <input type="radio" bind:group={role} value={option.value} />
            <strong>{option.name}</strong>
            <span>{option.hint}</span>
          </label>
        {/each}
      </div>
    </fieldset>
    <label class="text">Title<input bind:value={title} maxlength="120" autocomplete="off" /></label>
    <label class="text">Description (optional)<textarea rows="2" bind:value={description} maxlength="600" /></label>
    <p class="hint">
      Only the id of the file goes on chain. After you publish, add a download link for the file so that
      other people can see it.
    </p>
    <button type="submit" disabled={!image || !title.trim() || submitting}>
      {submitting ? 'Publishing…' : 'Publish image'}
    </button>
  </div>
</form>

<style lang="postcss">
  .artifact-form {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: 1.25rem; padding: 1.25rem;
    border: 1px solid hsl(var(--border)); border-radius: 1rem; background: hsl(var(--card) / 0.7);
  }
  .drop {
    position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 0.5rem; min-height: 14rem; padding: 1rem; text-align: center; cursor: pointer;
    border: 2px dashed hsl(var(--border)); border-radius: 0.75rem; font-size: 12px;
  }
  .drop:hover, .drop:focus-within { border-color: hsl(var(--primary)); }
  .drop input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .drop img { max-width: 100%; max-height: 14rem; object-fit: contain; border-radius: 0.5rem; }
  .drop span, .hint { color: hsl(var(--muted-foreground)); font-size: 12px; }
  .fields { display: flex; flex-direction: column; gap: 0.85rem; min-width: 0; }
  legend, .text { font-size: 12px; font-weight: 700; }
  .roles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; margin-top: 0.4rem; }
  .role {
    display: flex; flex-direction: column; gap: 0.15rem; padding: 0.55rem; cursor: pointer;
    border: 1px solid hsl(var(--border)); border-radius: 0.6rem; font-size: 12px;
  }
  .role input { position: absolute; opacity: 0; }
  .role span { color: hsl(var(--muted-foreground)); font-size: 11px; line-height: 1.35; }
  .role:has(:checked) { border-color: hsl(var(--primary)); background: hsl(var(--primary) / 0.12); }
  .role:focus-within { outline: 2px solid hsl(var(--ring)); outline-offset: 2px; }
  .text { display: flex; flex-direction: column; gap: 0.3rem; }
  .text input, .text textarea {
    width: 100%; padding: 0.55rem 0.7rem; border-radius: 0.6rem; font-size: 13px; font-weight: 400;
    border: 1px solid hsl(var(--border)); background: hsl(var(--background)); color: hsl(var(--foreground));
  }
  .error { font-size: 12px; color: hsl(0 70% 52%); }
  button {
    padding: 0.7rem; border-radius: 0.75rem; font-weight: 700; font-size: 13px; cursor: pointer;
    background: hsl(var(--primary)); color: hsl(var(--primary-foreground));
  }
  button:disabled { cursor: not-allowed; background: hsl(var(--muted)); color: hsl(var(--muted-foreground)); }
  @media (max-width: 700px) {
    .artifact-form { grid-template-columns: minmax(0, 1fr); }
    .roles { grid-template-columns: minmax(0, 1fr); }
  }
</style>
