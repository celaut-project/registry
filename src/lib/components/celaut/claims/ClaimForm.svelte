<script lang="ts">
  /**
   * ClaimForm — the form of an opinion about a claim. It reads as the sentence that the
   * publisher says: the first formal, the relation, the second formal, and true or false.
   */
  import { claimPlanOf, parsePairLines } from '$lib/descriptorClaims';
  import { isClaimId } from '$lib/registry/core.mjs';
  import type { ClaimType, DescriptorClaimCreationInput } from '$lib/types';

  /** Publishes the opinion. True if it was sent: the form is then empty again. */
  export let onPublish: (input: DescriptorClaimCreationInput) => Promise<boolean>;
  export let submitting = false;
  export let canPublish = true;

  const TYPES: Array<{ value: ClaimType; symbol: string; name: string; summary: string }> = [
    { value: 'descriptor-synonym', symbol: '≡', name: 'Synonym', summary: 'Two formals, one meaning' },
    { value: 'descriptor-subset', symbol: '⊂', name: 'Subset', summary: 'One formal is part of another' }
  ];

  let type: ClaimType = 'descriptor-synonym';
  let firstId = '';
  let secondId = '';
  let positive = true;
  let fromSecond = false;
  let pairLines = '';

  $: synonym = type === 'descriptor-synonym';
  $: fields = [
    { key: 'first', value: firstId, label: synonym ? 'First formal' : 'Smaller formal (the subset)' },
    { key: 'second', value: secondId, label: synonym ? 'Second formal' : 'Full formal (the whole)' }
  ];
  $: relation = synonym
    ? positive ? 'has the same meaning as' : 'does not have the same meaning as'
    : positive ? 'is a subset of' : 'is not a subset of';
  $: draft = buildDraft(type, firstId, secondId, positive, fromSecond, pairLines);

  /** The input of the form, or the reason why the two ids and the derivation are not a claim. */
  function buildDraft(
    type: ClaimType,
    firstId: string,
    secondId: string,
    positive: boolean,
    fromSecond: boolean,
    pairLines: string
  ): { input?: DescriptorClaimCreationInput; error?: string } {
    // A field with a fault shows it by itself.
    if (!isClaimId(firstId) || !isClaimId(secondId)) return {};
    try {
      const input: DescriptorClaimCreationInput = { type, firstId, secondId, positive };
      if (type === 'descriptor-synonym' && pairLines.trim()) {
        input.derivation = { from: fromSecond ? secondId : firstId, pairs: parsePairLines(pairLines) };
      }
      claimPlanOf(input);
      return { input };
    } catch (e: any) {
      // The builder puts the name of the type first; the reader of the form does not need it.
      return { error: String(e?.message || 'This is not a valid claim.').replace(/^descriptor-\w+: /, '') };
    }
  }

  /** An id has no white space: a paste with a line break is still one id. */
  function setId(key: string, event: Event) {
    const area = event.currentTarget as HTMLTextAreaElement;
    const value = area.value.replace(/\s/g, '');
    area.value = value;
    if (key === 'first') firstId = value;
    else secondId = value;
  }

  function swap() {
    [firstId, secondId] = [secondId, firstId];
  }

  async function submit() {
    if (!draft.input || !canPublish) return;
    if (await onPublish(draft.input)) {
      firstId = secondId = pairLines = '';
      positive = true;
      fromSecond = false;
    }
  }
</script>

<form class="claim-form" on:submit|preventDefault={submit}>
  <div>
    <h2>Publish an opinion</h2>
    <p class="subtitle">Say what you know about two formals. Your reputation stands behind it.</p>
  </div>

  <fieldset>
    <legend class="sr-only">Type of claim</legend>
    <div class="types">
      {#each TYPES as option}
        <label class="choice type">
          <input class="sr-only" type="radio" bind:group={type} value={option.value} />
          <span class="symbol" aria-hidden="true">{option.symbol}</span>
          <span class="type-name">{option.name}</span>
          <span class="summary">{option.summary}</span>
        </label>
      {/each}
    </div>
  </fieldset>

  <div class="sentence">
    {#each fields as field, i (field.key)}
      {@const valid = isClaimId(field.value)}
      {#if i === 1}
        <div class="connector">
          <span class="relation" class:negative={!positive}>{relation}</span>
          <button type="button" class="swap" on:click={swap} disabled={!firstId && !secondId} title="Swap the two formals" aria-label="Swap the two formals">⇅</button>
        </div>
      {/if}
      <div class="field" class:valid class:invalid={field.value && !valid}>
        <div class="field-head">
          <label for="claim-{field.key}">{field.label}</label>
          {#if valid}<span class="ok">✓ Valid id</span>{/if}
        </div>
        <textarea
          id="claim-{field.key}"
          rows="3"
          value={field.value}
          on:input={(e) => setId(field.key, e)}
          on:keydown={(e) => e.key === 'Enter' && e.preventDefault()}
          placeholder="Paste a formal id  <type>:<digest>"
          autocomplete="off"
          spellcheck="false"
          aria-invalid={field.value !== '' && !valid}
          aria-describedby={field.value && !valid ? `claim-${field.key}-fault` : undefined}
        />
        {#if field.value && !valid}
          <span class="fault" id="claim-{field.key}-fault">An id is 64 hex characters (0-9, a-f), a colon, and 64 more.</span>
        {/if}
      </div>
    {/each}
  </div>

  <fieldset>
    <legend>Is this true?</legend>
    <div class="verdicts">
      <label class="choice verdict yes">
        <input class="sr-only" type="radio" bind:group={positive} value={true} />
        <span aria-hidden="true">✓</span> Yes, support it
      </label>
      <label class="choice verdict no">
        <input class="sr-only" type="radio" bind:group={positive} value={false} />
        <span aria-hidden="true">✕</span> No, reject it
      </label>
    </div>
  </fieldset>

  {#if synonym}
    <details>
      <summary>Add a derivation <span class="tag">optional</span></summary>
      <div class="derivation">
        <p class="hint">
          With a derivation, a reader checks the claim alone and needs no trust: one formal is the other one
          with some ids replaced.
        </p>
        <fieldset>
          <legend>Start from</legend>
          <div class="from">
            <label><input type="radio" bind:group={fromSecond} value={false} /> First formal</label>
            <label><input type="radio" bind:group={fromSecond} value={true} /> Second formal</label>
          </div>
        </fieldset>
        <label class="stacked">
          <span>Replaced ids, one <code>old=new</code> in each line</span>
          <textarea class="pairs" rows="4" bind:value={pairLines} spellcheck="false" />
        </label>
      </div>
    </details>
  {/if}

  {#if draft.error}<p class="fault banner" role="alert">{draft.error}</p>{/if}

  <div class="footer">
    <button type="submit" class="publish" disabled={!draft.input || submitting || !canPublish}>
      {submitting ? 'Publishing…' : positive ? 'Publish support' : 'Publish rejection'}
    </button>
    <p class="hint">
      {#if !canPublish}
        Connect your wallet to publish.
      {:else if !draft.input && !draft.error}
        Fill in the two formal ids to publish.
      {:else}
        The opinion uses 1 token of your reputation proof.
      {/if}
    </p>
  </div>
</form>

<style lang="postcss">
  .claim-form {
    --yes: 142 55% 36%;
    --no: 0 68% 52%;
    display: flex; flex-direction: column; gap: 1.25rem; padding: 1.5rem;
    border: 1px solid hsl(var(--border) / 0.7); border-radius: 1rem;
    background: hsl(var(--card) / 0.7);
    box-shadow: 0 12px 32px -20px hsl(var(--foreground) / 0.35);
  }
  h2 { font-size: 1.05rem; font-weight: 800; }
  .subtitle, .hint, .summary { font-size: 12px; line-height: 1.5; color: hsl(var(--muted-foreground)); }
  fieldset { min-width: 0; }
  legend { font-size: 12px; font-weight: 700; margin-bottom: 0.5rem; }

  /* A radio that looks like a card. */
  .choice {
    cursor: pointer; border-radius: 0.75rem; border: 1px solid hsl(var(--border));
    transition: border-color 0.15s, background 0.15s, box-shadow 0.15s;
  }
  .choice:hover { border-color: hsl(var(--primary) / 0.6); }
  .choice:focus-within { outline: 2px solid hsl(var(--ring)); outline-offset: 2px; }

  .types, .verdicts { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .type { display: grid; grid-template-columns: auto 1fr; column-gap: 0.55rem; align-content: start; padding: 0.75rem; }
  .symbol { grid-row: span 2; font-size: 1.35rem; line-height: 1.2; color: hsl(var(--muted-foreground)); }
  .type-name { font-size: 13px; font-weight: 700; }
  .type:has(:checked) {
    border-color: hsl(var(--primary)); background: hsl(var(--primary) / 0.12);
    box-shadow: inset 0 0 0 1px hsl(var(--primary));
  }
  .type:has(:checked) .symbol { color: hsl(var(--foreground)); }

  .verdict { display: flex; align-items: center; justify-content: center; gap: 0.4rem; padding: 0.65rem; font-size: 13px; font-weight: 600; }
  .yes:has(:checked) { border-color: hsl(var(--yes)); background: hsl(var(--yes) / 0.12); color: hsl(var(--yes)); box-shadow: inset 0 0 0 1px hsl(var(--yes)); }
  .no:has(:checked) { border-color: hsl(var(--no)); background: hsl(var(--no) / 0.1); color: hsl(var(--no)); box-shadow: inset 0 0 0 1px hsl(var(--no)); }

  .sentence { display: flex; flex-direction: column; }
  .field { display: flex; flex-direction: column; gap: 0.35rem; }
  .field-head { display: flex; justify-content: space-between; gap: 0.5rem; font-size: 12px; font-weight: 700; }
  .ok { color: hsl(var(--yes)); font-weight: 600; }
  textarea {
    width: 100%; resize: none; padding: 0.6rem 0.75rem; border-radius: 0.6rem;
    border: 1px solid hsl(var(--border)); background: hsl(var(--background)); color: hsl(var(--foreground));
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.5;
    word-break: break-all;
  }
  textarea:focus { outline: none; border-color: hsl(var(--ring)); box-shadow: 0 0 0 3px hsl(var(--ring) / 0.2); }
  .valid textarea { border-color: hsl(var(--yes) / 0.6); }
  .invalid textarea { border-color: hsl(var(--no)); }
  textarea.pairs { resize: vertical; }

  /* The line that joins the two formals, with the relation on it. */
  .connector { display: flex; align-items: center; gap: 0.6rem; min-height: 3rem; padding-left: 1.1rem; }
  .connector::before { content: ''; align-self: stretch; border-left: 2px dashed hsl(var(--border)); }
  .relation {
    padding: 0.2rem 0.65rem; border-radius: 999px; font-size: 12px; font-weight: 700;
    background: hsl(var(--primary) / 0.18);
  }
  .relation.negative { background: hsl(var(--no) / 0.12); color: hsl(var(--no)); }
  .swap {
    margin-left: auto; width: 2rem; height: 2rem; border-radius: 999px; cursor: pointer;
    border: 1px solid hsl(var(--border)); background: hsl(var(--background));
  }
  .swap:hover:not(:disabled) { border-color: hsl(var(--primary)); }
  .swap:disabled { opacity: 0.4; cursor: default; }

  details { border: 1px dashed hsl(var(--border)); border-radius: 0.75rem; padding: 0.65rem 0.85rem; }
  summary { cursor: pointer; font-size: 12px; font-weight: 700; }
  .tag { margin-left: 0.35rem; font-weight: 500; color: hsl(var(--muted-foreground)); }
  .derivation { display: flex; flex-direction: column; gap: 0.85rem; margin-top: 0.75rem; }
  .from { display: flex; flex-wrap: wrap; gap: 1rem; font-size: 12px; }
  .from label { display: flex; align-items: center; gap: 0.35rem; }
  .stacked { display: flex; flex-direction: column; gap: 0.35rem; font-size: 12px; font-weight: 700; }

  .fault { font-size: 12px; line-height: 1.4; color: hsl(var(--no)); word-break: break-word; }
  .banner { padding: 0.6rem 0.75rem; border-radius: 0.6rem; background: hsl(var(--no) / 0.08); }

  .footer { display: flex; flex-direction: column; gap: 0.5rem; text-align: center; }
  .publish {
    width: 100%; padding: 0.75rem; border-radius: 0.75rem; font-size: 14px; font-weight: 700; cursor: pointer;
    background: hsl(var(--primary)); color: hsl(var(--primary-foreground));
  }
  .publish:hover:not(:disabled) { filter: brightness(0.96); }
  .publish:focus-visible, .swap:focus-visible { outline: 2px solid hsl(var(--ring)); outline-offset: 2px; }
  .publish:disabled { cursor: not-allowed; background: hsl(var(--muted)); color: hsl(var(--muted-foreground)); }

  @media (max-width: 420px) {
    .claim-form { padding: 1rem; }
    .types, .verdicts { grid-template-columns: 1fr; }
  }
</style>
