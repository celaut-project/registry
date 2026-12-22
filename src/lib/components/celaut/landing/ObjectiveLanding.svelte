<script lang="ts">
  /**
   * ObjectiveLanding — the landing page of an objective, made from its opinions with fixed
   * rules (`$lib/landing`): the text of the objective, its images, the services that solve it,
   * its benchmarks and the objectives that it extends.
   *
   * A service is shown by its id only, never by a name that somebody gives it: a name can
   * mislead. Its reputation and its score are the reasons to choose it.
   */
  import { walletConnected } from 'wallet-svelte-component';
  import BackButton from '../BackButton.svelte';
  import ArtifactForm from './ArtifactForm.svelte';
  import ArtifactCard from './ArtifactCard.svelte';
  import LayoutMagazine from './LayoutMagazine.svelte';
  import LayoutCollage from './LayoutCollage.svelte';
  import LayoutStory from './LayoutStory.svelte';
  import { openForum } from '../forumSidebar';
  import { topicOfId } from '$lib/forumTopic';
  import { toasts } from '../toastStore';
  import { reputation_proof, landing_layout } from '$lib/common/store';
  import { getMainReputationBox } from '$lib/reputationContext';
  import { demoMode } from '$lib/config';
  import { loadObjectiveArtifacts, createObjectiveArtifact, loadArtifactBytes, loadPageComments } from '$lib/data';
  import { formatServiceId } from '$lib/api';
  import { computeServiceScores } from '$lib/scoreGlobal';
  import { formatReputation } from '$lib/reputation';
  import { layoutOf, scoreOf, imageDataUrl, rankComments, layoutNamed } from '$lib/landing';
  import type { Objective, ObjectiveArtifact, ObjectiveArtifactCreationInput, PageComment } from '$lib/types';

  export let objective: Objective;
  export let objectives: Objective[] = [];
  export let onBack: () => void;
  export let onDetails: (objective: Objective) => void;
  export let onOpen: (objective: Objective) => void;
  /** Opens the form of a file-source for a file digest. */
  export let onAddSource: (digest: string) => void;

  let artifacts: ObjectiveArtifact[] = [];
  let loading = true;
  let adding = false;
  let submitting = false;
  /** The file that the user published last: it can need a download link. */
  let published: { title: string; fileId: string } | null = null;
  /** fileId -> data URL; null if no source gives the image. */
  let images: Record<string, string | null> = {};
  /** The id of a thing -> the comments about it that the page shows. */
  let comments: Record<string, PageComment[]> = {};

  $: layout = layoutOf(artifacts);
  $: services = rankServices(objective);
  $: parents = objectives.filter((o) => (objective.extends ?? []).some((e) => o.id.endsWith(e)));
  $: digestOf = (fileId: string) => fileId.slice(fileId.indexOf(':') + 1);

  $: pageLayout = layoutNamed($landing_layout);
  $: quotes = (comments[objective.id] ?? []).slice(0, 8);
  $: shared = {
    images: layout.gallery, quotes, urls: images, comments, submitting, onAnswer: answer, onDiscuss: discuss,
    onAddSource: (fileId: string) => onAddSource(digestOf(fileId)),
    onRetry: (artifact: ObjectiveArtifact) => loadImage(artifact, true)
  };

  const askedComments = new Set<string>();
  async function loadCommentsOf(thingId: string) {
    if (askedComments.has(thingId)) return;
    askedComments.add(thingId);
    try {
      const found = rankComments(await loadPageComments(thingId));
      comments = { ...comments, [thingId]: found };
    } catch {
      // The page is shown with no comments.
    }
  }

  function discussThing(id: string, title: string) {
    if ($demoMode) toasts.info('The discussion needs live mode.');
    else openForum(topicOfId(id), title);
  }
  const discuss = (artifact: ObjectiveArtifact) => discussThing(artifact.id, `Image: ${artifact.title}`);

  let loadedId = '';
  $: if (objective.id !== loadedId) {
    loadedId = objective.id;
    artifacts = [];
    published = null;
    adding = false;
    load(objective.id);
    loadCommentsOf(objective.id);
  }

  async function load(objectiveId: string) {
    loading = true;
    try {
      const found = await loadObjectiveArtifacts(objectiveId);
      if (objectiveId !== loadedId) return;
      artifacts = found;
      for (const a of found) {
        loadImage(a);
        loadCommentsOf(a.id);
      }
    } catch {
      toasts.error('Failed to load the images of this objective.');
    } finally {
      if (objectiveId === loadedId) loading = false;
    }
  }

  const asked = new Set<string>();
  async function loadImage(artifact: ObjectiveArtifact, again = false) {
    const key = artifact.fileId;
    if (asked.has(key) && !again) return;
    asked.add(key);
    let url: string | null = null;
    try {
      const bytes = await loadArtifactBytes(key);
      url = bytes ? imageDataUrl(bytes, artifact.mediaType) ?? null : null;
    } catch {
      url = null;
    }
    images = { ...images, [key]: url };
  }

  async function publish(input: ObjectiveArtifactCreationInput): Promise<boolean> {
    if (!$walletConnected && !$demoMode) {
      toasts.error('Connect your wallet first.');
      return false;
    }
    submitting = true;
    try {
      await createObjectiveArtifact({ ...input, tokenAmount: 1, mainBox: getMainReputationBox($reputation_proof) });
      toasts.success($demoMode ? 'Opinion published (demo mode).' : 'Opinion sent. It counts after the chain confirms it.');
      if (input.bytes) {
        adding = false;
        if (!$demoMode) published = { title: input.title, fileId: input.fileId };
      }
      await load(input.objectiveId);
      return true;
    } catch (e: any) {
      toasts.error(e?.message || 'Failed to publish the opinion.');
      return false;
    } finally {
      submitting = false;
    }
  }

  const answer = (a: ObjectiveArtifact, positive: boolean) =>
    publish({
      objectiveId: a.objectiveId, title: a.title, description: a.description, role: a.role,
      mediaType: a.mediaType, fileId: a.fileId, positive
    });

  async function share() {
    try {
      const url = new URL(window.location.href);
      url.search = `?landing=${encodeURIComponent(objective.id)}`;
      await navigator.clipboard.writeText(url.toString());
      toasts.info('Link copied.');
    } catch {
      toasts.error('The link could not be copied.');
    }
  }

  /** The images at the top of the page. Their votes are in a closed list, not in the gallery. */
  $: top = [layout.cover, layout.logo].flatMap((a) => (a ? [a] : []));
  $: topMissing = top.some((a) => images[a.fileId] === null);

  /** The services in the order of their score (SCORE.md), then of their reputation. */
  function rankServices(objective: Objective) {
    const scores = new Map(computeServiceScores(objective).map((s) => [s.serviceId, s]));
    return objective.coverages
      .flatMap((c) =>
        c.serviceId
          ? [{ serviceId: c.serviceId, reputation: c.reputation ?? 0, score: scores.get(c.serviceId)?.scoreGlobal ?? 0, results: scores.get(c.serviceId)?.resultCount ?? 0 }]
          : []
      )
      .sort((a, b) => b.score - a.score || b.reputation - a.reputation);
  }
</script>

<div class="landing">
  <BackButton label="Back" on:click={onBack} />

  <header class="hero" class:with-cover={layout.cover && images[layout.cover.fileId]}>
    {#if layout.cover && images[layout.cover.fileId]}
      <img class="cover" src={images[layout.cover.fileId]} alt={layout.cover.title} />
    {/if}
    <div class="hero-body">
      <div class="identity">
        {#if layout.logo && images[layout.logo.fileId]}
          <img class="logo" src={images[layout.logo.fileId]} alt={layout.logo.title} />
        {/if}
        <div>
          {#if objective.domain}<span class="domain">{objective.domain}</span>{/if}
          <h1>{objective.name}</h1>
        </div>
      </div>
      <p class="prose">{objective.prose || 'No description.'}</p>
      {#if objective.tags?.length}
        <ul class="tags">{#each objective.tags as tag}<li>{tag}</li>{/each}</ul>
      {/if}
      <div class="actions">
        <button type="button" class="primary" on:click={() => onDetails(objective)}>Benchmarks and details</button>
        <button type="button" on:click={share}>Copy link</button>
        <button type="button" on:click={() => discussThing(objective.id, objective.name)}>Discuss</button>
      </div>
      <dl class="stats">
        <div><dt>Solutions</dt><dd>{objective.coverages.length}</dd></div>
        <div><dt>Benchmarks</dt><dd>{objective.benchmarks.length}</dd></div>
        <div><dt>Results</dt><dd>{objective.resultCount ?? 0}</dd></div>
      </dl>
    </div>
  </header>

  <section>
    <div class="section-head">
      <h2>Images and voices</h2>
      <button type="button" on:click={() => (adding = !adding)} aria-expanded={adding}>{adding ? 'Close' : 'Add an image'}</button>
    </div>

    {#if adding}
      <ArtifactForm objectiveId={objective.id} onPublish={publish} {submitting} />
    {/if}

    {#if published}
      <div class="notice">
        <p><strong>One more step.</strong> “{published.title}” needs a download link. Wait until the first transaction is confirmed.</p>
        <button type="button" on:click={() => published && onAddSource(digestOf(published.fileId))}>Add a download link</button>
      </div>
    {/if}

    {#if loading && !artifacts.length}
      <p class="empty">Loading images…</p>
    {:else if !layout.gallery.length && !quotes.length}
      <p class="empty">{top.length ? 'No more images or comments yet.' : 'No images yet. Add the first one.'}</p>
    {:else if pageLayout === 'collage'}
      <LayoutCollage seed={objective.id} {...shared} />
    {:else if pageLayout === 'story'}
      <LayoutStory {...shared} />
    {:else}
      <LayoutMagazine seed={objective.id} {...shared} />
    {/if}

    {#if top.length}
      <details open={topMissing}>
        <summary>Opinions on the cover and the logo</summary>
        <div class="gallery">
          {#each top as artifact (artifact.id)}
            <ArtifactCard
              {artifact} {submitting} url={images[artifact.fileId]} onAnswer={answer}
              onAddSource={() => onAddSource(digestOf(artifact.fileId))} onRetry={() => loadImage(artifact, true)}
              onDiscuss={discuss} comments={comments[artifact.id]?.length ?? 0}
            />
          {/each}
        </div>
      </details>
    {/if}

    {#if layout.hidden.length}
      <details>
        <summary>{layout.hidden.length} hidden by opinions</summary>
        <ul class="rows">
          {#each layout.hidden as artifact (artifact.id)}
            <li>
              <div>
                <strong>{artifact.title}</strong>
                <span>{artifact.role} · for {artifact.positiveAmount} · against {artifact.negativeAmount} · reputation {scoreOf(artifact).score < 0 ? 'against' : 'even'}</span>
              </div>
              <button type="button" disabled={submitting} on:click={() => answer(artifact, true)}>Support</button>
            </li>
          {/each}
        </ul>
      </details>
    {/if}
  </section>

  <section id="landing-solutions">
    <h2>Solutions</h2>
    {#if services.length}
      <ul class="rows">
        {#each services.slice(0, 6) as service (service.serviceId)}
          <li>
            <div>
              <strong class="hash" title={service.serviceId}>{formatServiceId(service.serviceId)}</strong>
              <span>{service.results} {service.results === 1 ? 'result' : 'results'}</span>
            </div>
            <dl class="rank">
              <div><dt>Score</dt><dd>{service.score.toFixed(2)}</dd></div>
              <div><dt>Reputation</dt><dd>{formatReputation(service.reputation)}</dd></div>
            </dl>
          </li>
        {/each}
      </ul>
      {#if services.length > 6}<p class="hint">{services.length - 6} more in the details.</p>{/if}
    {:else}
      <p class="empty">No service solves this objective yet.</p>
    {/if}
  </section>

  {#if objective.benchmarks.length}
    <section>
      <h2>How solutions are measured</h2>
      <ul class="rows">
        {#each objective.benchmarks as benchmark (benchmark.id)}
          <li>
            <div>
              <strong>{benchmark.name}</strong>
              <span>{benchmark.description}</span>
            </div>
            <span class="count">{benchmark.results.length} {benchmark.results.length === 1 ? 'result' : 'results'}</span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if parents.length}
    <section>
      <h2>Builds on</h2>
      <ul class="rows">
        {#each parents as parent (parent.id)}
          <li><button type="button" on:click={() => onOpen(parent)}>{parent.name}</button></li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style lang="postcss">
  .landing { max-width: 68rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; display: flex; flex-direction: column; gap: 2.5rem; }
  section { display: flex; flex-direction: column; gap: 0.9rem; }
  .hero { overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: 1.25rem; background: hsl(var(--card) / 0.7); }
  .cover { display: block; width: 100%; aspect-ratio: 3 / 1; object-fit: cover; }
  .hero-body { display: flex; flex-direction: column; gap: 1rem; padding: clamp(1.25rem, 4vw, 2.5rem); }
  .identity { display: flex; align-items: center; gap: 1rem; min-width: 0; }
  .logo { width: 4.5rem; height: 4.5rem; flex: none; object-fit: contain; border-radius: 1rem; background: #fff; padding: 0.35rem; }
  .domain { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: hsl(var(--muted-foreground)); }
  h1 { font-size: clamp(1.75rem, 5vw, 2.75rem); font-weight: 800; line-height: 1.15; word-break: break-word; }
  h2 { font-size: 1.15rem; font-weight: 800; }
  .prose { max-width: 46rem; font-size: 1.05rem; line-height: 1.65; white-space: pre-line; word-break: break-word; }
  .tags, .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .tags li { font-size: 12px; padding: 0.2rem 0.65rem; border-radius: 999px; background: hsl(var(--muted)); }
  button {
    padding: 0.45rem 0.95rem; border-radius: 0.6rem; font-size: 13px; font-weight: 600; cursor: pointer;
    border: 1px solid hsl(var(--border));
  }
  button:hover:not(:disabled) { border-color: hsl(var(--primary)); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  button.primary { background: hsl(var(--primary)); color: hsl(var(--primary-foreground)); border-color: hsl(var(--primary)); }
  .stats { display: flex; gap: 2rem; padding-top: 1rem; border-top: 1px solid hsl(var(--border) / 0.6); }
  .stats div { display: flex; flex-direction: column-reverse; }
  .stats dt { font-size: 12px; color: hsl(var(--muted-foreground)); }
  .stats dd { font-size: 1.4rem; font-weight: 800; }
  .section-head { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
  .gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(16rem, 100%), 1fr)); gap: 1rem; }
  .rows { display: flex; flex-direction: column; gap: 0.5rem; }
  .rows li { display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: 0.75rem 1rem; border: 1px solid hsl(var(--border) / 0.7); border-radius: 0.75rem; }
  .rows li div { display: flex; flex-direction: column; min-width: 0; word-break: break-word; }
  .rows span, .hint { font-size: 12px; color: hsl(var(--muted-foreground)); }
  .count { white-space: nowrap; }
  .hash { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  .rank { display: flex; gap: 1.5rem; text-align: right; white-space: nowrap; }
  .rank dt { font-size: 11px; color: hsl(var(--muted-foreground)); }
  .rank dd { font-weight: 800; }
  details .gallery { margin-top: 0.5rem; }
  summary { cursor: pointer; font-size: 12px; font-weight: 700; margin-bottom: 0.5rem; }
  .notice { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.75rem; padding: 0.9rem 1rem; border-radius: 0.75rem; font-size: 13px; background: hsl(var(--primary) / 0.14); }
  .empty { padding: 2rem 1rem; text-align: center; font-size: 13px; color: hsl(var(--muted-foreground)); border: 1px dashed hsl(var(--border)); border-radius: 0.75rem; }
</style>
