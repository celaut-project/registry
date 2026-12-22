<script lang="ts">
  /**
   * ClaimsPage — claims of synonym and of subset about descriptors: a form to publish an
   * opinion and the list of the claims, with their positive and negative opinions.
   */
  import { onMount } from 'svelte';
  import { walletConnected } from 'wallet-svelte-component';
  import { toasts } from './toastStore';
  import InfoTip from './InfoTip.svelte';
  import { reputation_proof } from '$lib/common/store';
  import { getMainReputationBox } from '$lib/reputationContext';
  import { demoMode } from '$lib/config';
  import { loadDescriptorClaims, createDescriptorClaim } from '$lib/data';
  import ClaimForm from './claims/ClaimForm.svelte';
  import { isClaimId } from '$lib/registry/core.mjs';
  import type { DescriptorClaim, DescriptorClaimCreationInput } from '$lib/types';

  let submitting = false;

  let claims: DescriptorClaim[] = [];
  let filterId = '';
  let loading = false;

  $: filter = filterId.trim();
  $: filterError = filter !== '' && !isClaimId(filter);

  let request = 0;
  async function load(formalId: string) {
    const mine = ++request;
    loading = true;
    try {
      const found = await loadDescriptorClaims(formalId || undefined);
      // A newer search can end before this one.
      if (mine === request) claims = found;
    } catch {
      if (mine === request) {
        claims = [];
        toasts.error('Failed to load claims.');
      }
    } finally {
      if (mine === request) loading = false;
    }
  }

  onMount(() => load(''));

  async function publish(input: DescriptorClaimCreationInput): Promise<boolean> {
    if (!$walletConnected && !$demoMode) {
      toasts.error('Connect your wallet first.');
      return false;
    }
    submitting = true;
    try {
      await createDescriptorClaim({ ...input, tokenAmount: 1, mainBox: getMainReputationBox($reputation_proof) });
      toasts.success(
        $demoMode ? 'Opinion published (demo mode).' : 'Opinion sent. It is in the list after the chain confirms it.'
      );
      await load(filterError ? '' : filter);
      return true;
    } catch (e: any) {
      toasts.error(e?.message || 'Failed to publish the opinion.');
      return false;
    } finally {
      submitting = false;
    }
  }

  const answer = (claim: DescriptorClaim, positive: boolean) =>
    publish({ type: claim.type, firstId: claim.firstId, secondId: claim.secondId, positive });

  const derivationOf = (claim: DescriptorClaim) => claim.opinions.find((o) => o.derivation)?.derivation;
</script>

<div class="claims">
  <header>
    <h1>
      Descriptor claims
      <InfoTip title="What is a claim?">
        <p>A <strong>synonym</strong> claim says that two formals have one meaning although their bytes differ.</p>
        <p>A <strong>subset</strong> claim says that a party that implements the second formal also implements the first.</p>
        <p>A claim is not a proof. Each reader decides which claims it accepts.</p>
      </InfoTip>
    </h1>
  </header>

  <div class="layout">
    <ClaimForm onPublish={publish} {submitting} canPublish={$walletConnected || $demoMode} />

    <section class="list">
      <form class="search" on:submit|preventDefault={() => !filterError && load(filter)}>
        <input class="id" bind:value={filterId} placeholder="Formal id (empty: all claims)" aria-label="Formal id" autocomplete="off" spellcheck="false" />
        <button type="submit" disabled={filterError || loading}>Search</button>
      </form>
      {#if filterError}<p class="error">Write a full id: 64 hex characters, a colon, 64 hex characters.</p>{/if}

      {#if loading}
        <p class="empty">Loading claims…</p>
      {:else if claims.length === 0}
        <p class="empty">No claims found.</p>
      {:else}
        {#each claims as claim (`${claim.type} ${claim.firstId} ${claim.secondId}`)}
          {@const derivation = derivationOf(claim)}
          <article class="card">
            <h3>{claim.type === 'descriptor-synonym' ? 'Synonym' : 'Subset'}</h3>
            <code>{claim.firstId}</code>
            <span class="relation">{claim.type === 'descriptor-synonym' ? 'has the same meaning as' : 'is a subset of'}</span>
            <code>{claim.secondId}</code>
            <p class="weights">
              For: <strong>{claim.positiveAmount}</strong> · Against: <strong>{claim.negativeAmount}</strong> ·
              {claim.opinions.length} {claim.opinions.length === 1 ? 'opinion' : 'opinions'}
            </p>
            {#if derivation}
              <details>
                <summary>Derivation (not checked by the registry)</summary>
                <code>from={derivation.from}</code>
                {#each derivation.pairs as pair}<code>{pair.old}={pair.new}</code>{/each}
              </details>
            {/if}
            <div class="actions">
              <button type="button" disabled={submitting} on:click={() => answer(claim, true)}>Support</button>
              <button type="button" disabled={submitting} on:click={() => answer(claim, false)}>Reject</button>
            </div>
          </article>
        {/each}
      {/if}
    </section>
  </div>
</div>

<style lang="postcss">
  .claims { display: flex; flex-direction: column; gap: 1.25rem; }
  h1 { display: flex; align-items: center; gap: 0.5rem; font-size: 1.4rem; font-weight: 800; }
  h3 { font-size: 12px; font-weight: 700; text-transform: uppercase; color: hsl(var(--muted-foreground)); }
  .layout { display: grid; grid-template-columns: minmax(0, 26rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  .card {
    display: flex; flex-direction: column; gap: 0.5rem; padding: 1.25rem;
    border: 1px solid hsl(var(--border) / 0.5); border-radius: 0.75rem;
  }
  .list { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
  input {
    width: 100%; padding: 8px 10px; border-radius: 8px; font-size: 13px;
    border: 1px solid hsl(var(--border) / 0.6); background: hsl(var(--background)); color: hsl(var(--foreground));
  }
  summary { cursor: pointer; font-size: 12px; font-weight: 600; }
  .id, code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  code { display: block; word-break: break-all; }
  .relation, .weights, .empty { font-size: 12px; color: hsl(var(--muted-foreground)); }
  .empty { padding: 3rem 1rem; text-align: center; }
  .error { font-size: 12px; color: hsl(0 80% 60%); word-break: break-word; }
  .search, .actions { display: flex; gap: 0.5rem; }
  button {
    padding: 7px 14px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer;
    border: 1px solid hsl(var(--border) / 0.6);
  }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  @media (max-width: 900px) { .layout { grid-template-columns: minmax(0, 1fr); } }
</style>
