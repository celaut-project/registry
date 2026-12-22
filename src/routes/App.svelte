<script lang="ts">
  import { onMount } from "svelte";
  import { browser } from "$app/environment";
  import Theme from "./Theme.svelte";
  import { WalletButton, WalletAddressChangeHandler, walletConnected, walletAddress, walletBalance } from "wallet-svelte-component";
  // Forum is now rendered by a single full-height side-rail panel
  // (see ForumSidebar.svelte). Each "dialogue" button funnels through
  // `openForum(topicId, title)` instead of mounting its own Forum copy.
  import { web_explorer_uri_addr, web_explorer_uri_token, reputation_proof, explorer_uri, source_explorer_url } from "$lib/common/store";
  import { FileCard, FileSourceCreation, fetchFileSourcesByHash } from "source-application";
  import type { FileSource } from "source-application";
  import { writable } from "svelte/store";
  import ObjectiveCard from "$lib/components/ObjectiveCard.svelte";
  import SkeletonCard from "$lib/components/SkeletonCard.svelte";
  import FooterComponent from "$lib/components/Footer.svelte";

  // ── Feature expansion components ───────────────────────────────────────────
  import Toast from "$lib/components/celaut/Toast.svelte";
  import CategoryFilter from "$lib/components/celaut/CategoryFilter.svelte";
  import RunServiceButton from "$lib/components/celaut/RunServiceButton.svelte";
  import ServiceInfoFilterBar from "$lib/components/celaut/ServiceInfoFilterBar.svelte";
  import { serviceFilters, serviceInfoRegistry, serviceMatches, resetServiceInfo } from "$lib/serviceFilters";
  import SortDropdown from "$lib/components/celaut/SortDropdown.svelte";
  import HowItWorks from "$lib/components/celaut/HowItWorks.svelte";
  import ObjectiveLeaderboard from "$lib/components/celaut/ObjectiveLeaderboard.svelte";
  import InfoTip from "$lib/components/celaut/InfoTip.svelte";
  import ExplorerLink from "$lib/components/celaut/ExplorerLink.svelte";
  import ProfileAvatar from "$lib/components/celaut/ProfileAvatar.svelte";
  import ClaimCoverageButton from "$lib/components/celaut/ClaimCoverageButton.svelte";
  import ShareModal from "$lib/components/celaut/ShareModal.svelte";
  import ProfileDetailsCard from "$lib/components/celaut/ProfileDetailsCard.svelte";
  import SubmitFormEnhancements from "$lib/components/celaut/SubmitFormEnhancements.svelte";
  import FormalSpecEditor from "$lib/components/celaut/FormalSpecEditor.svelte";
  import ForumSidebar from "$lib/components/celaut/ForumSidebar.svelte";
  import BackButton from "$lib/components/celaut/BackButton.svelte";
  import ObjectiveDetailView from "$lib/components/celaut/ObjectiveDetailView.svelte";
  import { openForum } from "$lib/components/celaut/forumSidebar";
  import { relationTopicOfObjectives } from "$lib/forumTopic";
  import { contentSourceOf } from "$lib/contentSourceOffer";
  import ContentLinkField from "$lib/components/celaut/ContentLinkField.svelte";
  import { toasts } from "$lib/components/celaut/toastStore";
  import { portal } from "$lib/actions/portal";

  // ── API & Types ────────────────────────────────────────────────────────────
  import { formatServiceId, formatSourceHash, EXPLORER_API } from "$lib/api";
  import { fetchProofById, type ReputationProof } from "sigma-reputation-system";
  import { loadObjectives as loadObjectivesFromData, hydrateObjective as hydrateObjectiveFromData } from "$lib/data";
  import { createObjective, createBenchmark as createBenchmarkEntity } from "$lib/data";
  import type { Objective, Coverage, Benchmark, Result } from "$lib/types";
  import { categoryIcon, categoryColor } from "$lib/categoryIcons";
  import { calculateObjectiveReputation, calculateBenchmarkReputation, calculateResultReputation, formatReputation, NANOERG_PER_ERG } from "$lib/reputation";
  import {
    buildComparisonTensor,
    aggregateMetricForService,
    bucketByDescriptor,
    formatMetricValue,
    type ComparisonTensor
  } from "$lib/scoring";
  import { computeServiceScores, type ServiceScore } from "$lib/scoreGlobal";
  import { getUserProfiles, ensureUserProfile, boostProfileReputation, createAdditionalProfile, updateProfileContent } from "$lib/profileBootstrap";
  import { getMainReputationBox } from "$lib/reputationContext";
  import { demoMode } from "$lib/config";
  import { viewedProfileId, viewedNetworkId, viewedServiceId, networkPageReturn } from "$lib/stores";
  import NetworkPage from "$lib/components/celaut/NetworkPage.svelte";
  import ClaimsPage from "$lib/components/celaut/ClaimsPage.svelte";
  import SettingsModal from "$lib/components/SettingsModal.svelte";
  import Settings from "lucide-svelte/icons/settings";
  import ObjectiveLanding from "$lib/components/celaut/landing/ObjectiveLanding.svelte";
  import ServicePage from "$lib/components/celaut/ServicePage.svelte";

  // ── Reputation threshold for hiding related objectives ─────────────────────────
  // If objective A references objective B via extends, and A's reputation >= this
  // threshold, then B is hidden from the main gallery (still accessible from A's detail).
  // Default 0 = any relationship hides the related objective.
  const REPUTATION_THRESHOLD = 0;

  // ── State ──────────────────────────────────────────────────────────────────
  let objectives: Objective[] = [];
  let selectedObjective: Objective | null = null;
  let loading = true;
  let error: string | null = null;
  let searchQuery = "";
  // Google-style landing: the hero shows only the centered search box until the
  // user types a non-empty query. All the gallery/stats/controls below the hero
  // are gated on `hasQuery` so the initial page is search-first with no scroll.
  $: hasQuery = searchQuery.trim().length > 0;

  // Lazy hydration: objectives load lightweight (names/tags only). We hydrate the
  // heavy relations (coverages/benchmarks/results) only for objectives the user
  // actually surfaces via search or opens in detail.
  let hydratedBoxIds = new Set<string>();
  async function ensureHydrated(list: Objective[]) {
    let changed = false;
    for (const s of list) {
      if (hydratedBoxIds.has(s.id)) continue;
      hydratedBoxIds.add(s.id);
      try {
        await hydrateObjectiveFromData(s);
        changed = true;
      } catch (e) {
        // Leave this objective's coverage/benchmark/result counts at 0 rather than
        // blocking the gallery; a later interaction can retry.
      }
    }
    if (changed) {
      objectives = objectives; // force Svelte reactivity after in-place hydration
      // If the objective currently open in the detail view was just hydrated, its
      // coverages/benchmarks arrays were replaced in place — but `selectedObjective`
      // still points at the same object reference, so the detail view's counters
      // (`selectedObjective.benchmarks.length`) and lists would stay frozen on the
      // pre-hydration (empty) snapshot. Reassign to publish the hydrated data so
      // the counter and its list always reflect the same, populated arrays.
      if (selectedObjective && list.some((s) => s.id === selectedObjective!.id)) {
        selectedObjective = selectedObjective;
      }
    }
  }
  // Minimum-reputation gallery filter: hide objectives whose aggregate reputation
  // falls below this threshold. 0 = show everything (default).
  let minReputation = 0;
  // Secondary filters (e.g. min-reputation) are collapsed behind a small
  // "Filters" disclosure to keep the results view Google-clean; only opened on
  // demand.
  let showAdvancedFilters = false;
  // "" = no tab highlighted (used while the profile-detail view is open).
  let activeTab: "gallery" | "submit" | "profile" | "networks" | "claims" | "howitworks" | "" = "gallery";
  let detailVisible = false;
  // When the Submit tab is reached via "Modify Objective", remember the objective the
  // user came from so we can offer a back button to its detail view (mirrors
  // the back-navigation the profile detail view has).
  let returnToObjective: Objective | null = null;
  // "Share Objective" modal (opened from the objective detail header).
  let shareModalOpen = false;
  // Deep-link target from `?objective=<boxId>`: resolved to a selected objective once
  // the gallery has loaded (see the reactive block below).
  let pendingObjectiveId: string | null = null;

  // ── Island header scroll behaviour ───────────────────────────────────────
  // Hide the floating header when scrolling down, reveal it when scrolling up
  // (mirrors the game-of-prompts/app navbar). A small delta threshold avoids
  // jitter on trackpads.
  let navHidden = false;

  // Detail view sub-tab
  let detailTab: "benchmarks" | "coverages" | "compare" = "benchmarks";
  let selectedBenchmarkId: string | null = null;

  // Create Benchmark form is now a collapsible inline panel, not a tab.
  let showCreateBenchmarkForm = false;

  // Feature expansion state
  let activeCategory = "all";
  let currentSort = "name";
  // Count of active secondary filters, shown as a badge on the "Filters"
  // disclosure so users know facets are applied even while the panel is closed.
  $: activeFilterCount = (activeCategory !== "all" ? 1 : 0) + (minReputation > 0 ? 1 : 0);
  let validationErrors: Record<string, string> = {};
  let enhancementsRef: SubmitFormEnhancements;

  // Submit objective form
  let newObjectiveName = "";
  let newObjectiveProse = "";
  let newObjectiveFormal = "";
  let newObjectiveTags = "";
  let newObjectiveDomain = "";
  let submitting = false;
  let submitTx: string | null = null;
  let submitError: string | null = null;

  // Create Benchmark form — multi-metric, multi-descriptor authoring
  // aligned with current Benchmark/BenchmarkCreationInput shape in types.ts.
  let benchmarkName = "";
  let benchmarkDescription = "";
  let benchmarkMetrics: { name: string; description: string; unit: string; higherIsBetter: boolean }[] = [
    { name: "", description: "", unit: "", higherIsBetter: true }
  ];
  let benchmarkDescriptors: { name: string; description: string; unit: string }[] = [];
  let benchmarkSourceHash = "";
  let benchmarkContentLink = "";
  let benchmarkContentManifest = false;
  let objectiveContentLink = "";
  let objectiveContentManifest = false;
  let benchmarkSubmitting = false;
  let relatedObjectiveBoxIds: string[] = [];

  function addBenchmarkMetric() {
    benchmarkMetrics = [...benchmarkMetrics, { name: "", description: "", unit: "", higherIsBetter: true }];
  }
  function removeBenchmarkMetric(i: number) {
    benchmarkMetrics = benchmarkMetrics.filter((_, idx) => idx !== i);
  }
  function addBenchmarkDescriptor() {
    benchmarkDescriptors = [...benchmarkDescriptors, { name: "", description: "", unit: "" }];
  }
  function removeBenchmarkDescriptor(i: number) {
    benchmarkDescriptors = benchmarkDescriptors.filter((_, idx) => idx !== i);
  }

  // Wallet/profile bootstrap state
  let userProfiles: Awaited<ReturnType<typeof getUserProfiles>> = [];
  let profileLoading = false;
  let profileError: string | null = null;
  let profileCreateTx: string | null = null;
  let createProfileSubmitting = false;
  let profileSacrificeErg = "0";
  let lastProfileLookupKey = "";

  // ── Reputation profile actions (burn / new profile) ──────────────────────
  // Profile-data editing lives inside ProfileDetailsCard's own modal, which
  // dispatches the full key/value set via `updateProfileData` (PUT semantics).
  let showBurnModal = false;
  let burnErgAmount = "";
  let burnSubmitting = false;
  let showNewProfileModal = false;
  let newProfileSacrifice = "0";
  let newProfileSubmitting = false;
  // Source-application state
  let objectiveSources: FileSource[] = [];
  let showFileSourceModal = false;
  let modalFileHash = "";

  let settingsOpen = false;

  // ── Landing page of an objective (?landing=<objective id>) ───────────────────
  let landingId: string | null = null;
  $: landingObjective = landingId ? objectives.find((o) => o.id === landingId) ?? null : null;
  $: if (landingObjective) ensureHydrated([landingObjective]);

  function setLanding(id: string | null) {
    landingId = id;
    if (!browser) return;
    const u = new URL(window.location.href);
    if (id) u.searchParams.set("landing", id);
    else u.searchParams.delete("landing");
    if (u.href !== window.location.href) window.history.pushState({}, "", u);
  }

  /** Open the landing page; it replaces the detail view of the objective. */
  function openLanding(objective: Objective) {
    selectedObjective = null;
    detailVisible = false;
    syncObjectiveParam(null);
    setLanding(objective.id);
    if (browser) window.scrollTo({ top: 0, behavior: "auto" });
  }

  function openFileSourceModal(hash: string) {
    modalFileHash = hash;
    showFileSourceModal = true;
  }

  async function copyToClipboard(value: string, message = 'Copied to clipboard') {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toasts.info(message);
    } catch {
      toasts.error('Failed to copy');
    }
  }

  function handleFileSourceAdded(txId: string) {
    toasts.info(`Source registered! Tx: ${txId.slice(0, 12)}…`);
    showFileSourceModal = false;
    // Reload sources for the current objective
    if (selectedObjective?.sourceHash) {
      loadObjectiveSources(selectedObjective.sourceHash);
    }
  }

  // Per-hash cache for source-application lookups. Selecting an objective, navigating
  // away, then returning shouldn't trigger another Explorer round-trip — the
  // source-application mapping is content-addressed by Blake2b256, so it never
  // changes for a given hash within a session.
  const fileSourceCache = new Map<string, FileSource[]>();

  async function fetchFileSourcesCached(hash: string): Promise<FileSource[]> {
    const hit = fileSourceCache.get(hash);
    if (hit) return hit;
    const fetched = (await fetchFileSourcesByHash($explorer_uri, hash)) ?? [];
    fileSourceCache.set(hash, fetched);
    return fetched;
  }

  async function loadObjectiveSources(hash: string) {
    try {
      objectiveSources = await fetchFileSourcesCached(hash);
    } catch {
      objectiveSources = [];
    }
  }

  // Reload sources when the selected objective changes. Gated on sourceHash because
  // objectives without a declared source can never resolve in source-application.
  $: if (selectedObjective?.sourceHash) {
    loadObjectiveSources(selectedObjective.sourceHash);
  } else {
    objectiveSources = [];
  }

  // Compute reputation for selected objective — label is RELATIVE to all sibling
  // objectives, so we pass the full population (thresholds built once inside).
  $: selectedObjectiveReputation = selectedObjective ? calculateObjectiveReputation(selectedObjective, objectives) : null;

  // Reset the per-objective service-info registry + filters whenever the opened objective
  // changes, so stale service data from a previous objective can't leak into the
  // coverage filters.
  let lastServiceObjectiveId: string | null = null;
  $: if ((selectedObjective?.id ?? null) !== lastServiceObjectiveId) {
    lastServiceObjectiveId = selectedObjective?.id ?? null;
    resetServiceInfo();
  }

  // Category glyph for the detail title — swaps the old profile avatar for the
  // objective's category icon (with its accent color), mirroring ObjectiveDetail.svelte.
  $: DetailCategoryIcon = categoryIcon(selectedObjective?.domain);

  // ── Best service highlight ────────────────────────────────────────────────
  // Surfaces the "best" service for an objective as a prominent card with a download
  // link when source-application has a binary registered for it. "Best" is the
  // Coverage whose serviceId scored highest across all benchmarks attached to
  // the objective, weighted by each benchmark's own reputation (so a service that
  // wins on a heavily-vouched benchmark beats one that wins on an obscure one).

  // An objective's "recommended" service is ranked by COMPOSITE SCORE + REPUTATION.
  // `selectedObjective.coverages` already merges direct coverage boxes AND
  // result-derived services (see loadCoverages), so it is the full candidate
  // pool. Crucially we DON'T drop services that lack comparative benchmark data:
  // the comparison tensor's z-score composite is 0 for a lone/unscored service,
  // so a unique service that only entered via a Result (composite 0, rep 0) must
  // still surface — it's simply the single best candidate.

  /**
   * Recommended service for the selected objective. Score = tensor composite score
   * (0 when the service has no comparative data) + the service's own reputation.
   * Highest score wins; a sole candidate always shows. Null only when the objective
   * has no service candidates at all.
   */
  // Computed in the MARKUP (via `{#each [computeRecommendedService(selectedObjective)]}`),
  // NOT a `$:` reactive. An objective's `coverages` get populated by in-place mutation
  // after the objective is selected (notably on a `?objective=` deep link); that mutates
  // the existing object without reassigning `selectedObjective` or `objectives`, so no
  // reactive statement is ever invalidated and the card stayed permanently hidden.
  // Markup expressions re-evaluate on every render, so they always see the latest
  // coverages — the reliable place to derive this.
  function computeRecommendedService(objective: Objective | null) {
    if (!objective) return null;
    const candidates = objective.coverages.filter((c) => c.serviceId);
    if (!candidates.length) return null;
    // Rank by the SCORE.md global score (verified performance + reputation).
    // Wrapped defensively so sparse/edge-case data can't make the card vanish —
    // a sole result-derived service still surfaces (it's simply the top candidate).
    let scoreById = new Map<string, ServiceScore>();
    try {
      scoreById = new Map(computeServiceScores(objective).map((s) => [s.serviceId, s]));
    } catch {
      scoreById = new Map();
    }
    const ranked = candidates
      .map((coverage) => {
        const s = scoreById.get(coverage.serviceId!);
        return {
          coverage,
          scoreGlobal: s?.scoreGlobal ?? 0,
          scorePerf: s?.scorePerf ?? null,
          reputation: coverage.reputation ?? 0,
        };
      })
      .sort((a, b) => b.scoreGlobal - a.scoreGlobal || b.reputation - a.reputation);
    return ranked[0] ?? null;
  }

  // Optional download convenience on the recommended service (NOT part of
  // selection). Returns a STABLE promise per serviceId so the markup `{#await}`
  // doesn't re-fetch/flicker on every render.
  const NO_DOWNLOAD: Promise<FileSource | null> = Promise.resolve(null);
  const recommendedDownloadCache = new Map<string, Promise<FileSource | null>>();
  function recommendedDownloadPromise(serviceId: string | undefined): Promise<FileSource | null> {
    if (!serviceId) return NO_DOWNLOAD;
    let pr = recommendedDownloadCache.get(serviceId);
    if (!pr) {
      pr = fetchFileSourcesCached(serviceId)
        .then((srcs) =>
          srcs.length
            ? [...srcs].sort((a, b) => (b?.reputationAmount ?? 0) - (a?.reputationAmount ?? 0))[0]
            : null,
        )
        .catch(() => null);
      recommendedDownloadCache.set(serviceId, pr);
    }
    return pr;
  }

  // ── Load objectives from active provider ────────────────────────────────────────
  async function loadObjectives() {
    loading = true;
    error = null;
    try {
      objectives = await loadObjectivesFromData();
    } catch (e: any) {
      // Live mode: surface the error instead of silently swapping in mock data.
      // Demo mode: errors here would mean the mockDb itself failed — also worth surfacing.
      objectives = [];
      error = e?.message || "Failed to load objectives.";
    } finally {
      loading = false;
    }
  }

  async function refreshObjectives(preserveSelectedBoxId: string | null = selectedObjective?.id ?? null) {
    const selectedBoxId = preserveSelectedBoxId;
    await loadObjectives();
    if (selectedBoxId) {
      selectedObjective = objectives.find((objective) => objective.id === selectedBoxId) ?? selectedObjective;
    }
  }

  async function loadUserProfileState() {
    if ($demoMode || !$walletConnected) {
      userProfiles = [];
      profileError = null;
      profileCreateTx = null;
      reputation_proof.set(null);
      return;
    }

    profileLoading = true;
    profileError = null;
    try {
      const profiles = await getUserProfiles($explorer_uri);
      userProfiles = profiles;
      reputation_proof.set(profiles[0] ?? null);
    } catch (e: any) {
      userProfiles = [];
      reputation_proof.set(null);
      profileError = e?.message || "Failed to load reputation profiles.";
    } finally {
      profileLoading = false;
    }
  }

  async function handleCreateProfile() {
    if ($demoMode) {
      toasts.info("Profile creation is only needed in live mode.");
      return;
    }
    if (!$walletConnected) {
      toasts.error("Connect your wallet first.");
      return;
    }

    createProfileSubmitting = true;
    profileError = null;
    profileCreateTx = null;

    try {
      const parsedErg = Number(profileSacrificeErg || "0");
      if (!Number.isFinite(parsedErg) || parsedErg < 0) {
        throw new Error("Sacrifice must be a valid non-negative ERG amount.");
      }

      const sacrificeErg = parsedErg > 0 ? BigInt(Math.round(parsedErg * 1e9)) : 0n;
      const result = await ensureUserProfile($explorer_uri, {
        totalSupply: 1,
        sacrificeErg
      });

      if (result.status === "created") {
        profileCreateTx = result.txId;
        toasts.success("Reputation profile created.");
      } else {
        toasts.info("A reputation profile already exists for this wallet.");
      }

      await loadUserProfileState();
    } catch (e: any) {
      profileError = e?.message || "Profile creation failed.";
      toasts.error(profileError || "Profile creation failed.");
    } finally {
      createProfileSubmitting = false;
    }
  }

  function currentMainBox() {
    return getMainReputationBox($reputation_proof);
  }

  // ── Reputation profile action handlers ───────────────────────────────────
  /** Guard: profile actions are on-chain writes — live mode + wallet + proof. */
  function ensureLiveProfile(): boolean {
    if ($demoMode) {
      toasts.info("Switch off demo mode to manage your profile on-chain.");
      return false;
    }
    if (!$walletConnected) {
      toasts.error("Connect your wallet first.");
      return false;
    }
    if (!$reputation_proof) {
      toasts.error("No reputation profile loaded.");
      return false;
    }
    return true;
  }

  /** The active profile's self/main box, used as the target for writes. */
  function activeProfileBox() {
    return getMainReputationBox($reputation_proof);
  }

  function openBurnModal() {
    if (!ensureLiveProfile()) return;
    burnErgAmount = "";
    showBurnModal = true;
  }

  async function submitBurn() {
    if (!ensureLiveProfile()) return;
    const box = activeProfileBox();
    if (!box) {
      toasts.error("No profile box found to burn against.");
      return;
    }
    const parsed = Number(burnErgAmount || "0");
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toasts.error("Enter a positive ERG amount to burn.");
      return;
    }
    burnSubmitting = true;
    try {
      const nanoErg = BigInt(Math.round(parsed * 1e9));
      await boostProfileReputation($explorer_uri, box, nanoErg);
      toasts.success(`Burned ${parsed} ERG to your profile.`);
      showBurnModal = false;
      await loadUserProfileState();
    } catch (e: any) {
      toasts.error(e?.message || "Burn failed.");
    } finally {
      burnSubmitting = false;
    }
  }

  /**
   * Persist the full profile-data object (PUT semantics). The card's edit modal
   * dispatches the complete key/value set, so we write it verbatim — this both
   * adds and modifies fields in one update of the self/profile box.
   */
  async function handleUpdateProfileData(data: Record<string, unknown>) {
    if (!ensureLiveProfile()) return;
    const box = activeProfileBox();
    if (!box) {
      toasts.error("No profile box found.");
      return;
    }
    try {
      await updateProfileContent($explorer_uri, box, data);
      toasts.success("Profile data updated.");
      await loadUserProfileState();
    } catch (e: any) {
      toasts.error(e?.message || "Failed to update profile data.");
    }
  }

  /** Navigate from a profile-card entity (objective/benchmark/service/result) to its objective page. */
  function handleNavigateObjective(boxId: string) {
    const objective = objectives.find((s) => s.id === boxId);
    viewedProfileId.set(null);
    activeTab = "gallery";
    if (objective) selectObjective(objective);
  }

  // ── Tab navigation ────────────────────────────────────────────────────────
  // Classic header tabs: clicking a tab sets `activeTab` and swaps the main
  // content to that tab's view. Only the Gallery tab is itself a scroll page
  // (search hero → objectives grid → how-it-works); every other route is a plain
  // tab. Any open overlay (objective/network/service/profile detail) is closed first.

  function clearOverlays() {
    selectedObjective = null;
    returnToObjective = null;
    viewedProfileId.set(null);
    viewedNetworkId.set(null);
    viewedServiceId.set(null);
    networkPageReturn.set(null);
    syncObjectiveParam(null);
    setLanding(null);
    if (browser) {
      const u = new URL(window.location.href);
      u.searchParams.delete("network");
      u.searchParams.delete("service");
      window.history.pushState({}, "", u);
    }
  }

  /** Switch to a header tab, closing any open detail overlay and resetting scroll. */
  function openTab(tab: typeof activeTab) {
    activeTab = tab;
    clearOverlays();
    if (browser) window.scrollTo({ top: 0, behavior: "auto" });
  }

  /** Networks tab: the browse list renders inside the tab (no overlay). */
  function openNetworksTab() {
    openTab("networks");
  }

  // Hero search submit: the input already filters live via `searchQuery`, so the
  // arrow/Enter simply scrolls the results (objectives grid) into view.
  function submitHeroSearch() {
    if (browser) document.getElementById("objectives-section")?.scrollIntoView({ behavior: "smooth" });
  }

  function openNewProfileModal() {
    if ($demoMode) {
      toasts.info("Switch off demo mode to create a profile.");
      return;
    }
    if (!$walletConnected) {
      toasts.error("Connect your wallet first.");
      return;
    }
    newProfileSacrifice = "0";
    showNewProfileModal = true;
  }

  async function submitNewProfile() {
    if ($demoMode || !$walletConnected) {
      toasts.error("Connect a wallet in live mode first.");
      return;
    }
    const parsed = Number(newProfileSacrifice || "0");
    if (!Number.isFinite(parsed) || parsed < 0) {
      toasts.error("Sacrifice must be a non-negative ERG amount.");
      return;
    }
    newProfileSubmitting = true;
    try {
      const sacrificeErg = parsed > 0 ? BigInt(Math.round(parsed * 1e9)) : 0n;
      await createAdditionalProfile($explorer_uri, { totalSupply: 1, sacrificeErg });
      toasts.success("New reputation profile created.");
      showNewProfileModal = false;
      await loadUserProfileState();
    } catch (e: any) {
      toasts.error(e?.message || "Failed to create profile.");
    } finally {
      newProfileSubmitting = false;
    }
  }

  /** Switch the globally-active profile to another one held by the wallet. */
  function handleSelectProfile(tokenId: string) {
    const next = userProfiles.find((p) => p.token_id === tokenId);
    if (!next) return;
    reputation_proof.set(next);
    toasts.info(`Switched to profile ${tokenId.slice(0, 6)}…`);
  }

  function requireProfileForWrite(): boolean {
    if ($demoMode) return true;
    if (!$walletConnected) {
      toasts.error("Connect your wallet first.");
      return false;
    }
    if (!currentMainBox()) {
      toasts.error("Create a reputation profile first.");
      return false;
    }
    return true;
  }

  // Reload when demo mode or wallet state changes
  let demoModeInitialized = false;
  $: {
    const _dm = $demoMode;
    if (browser && demoModeInitialized) {
      loadObjectives();
    }
    demoModeInitialized = true;
  }

  $: {
    const profileLookupKey = `${$demoMode}:${$walletConnected}:${$walletAddress || ""}`;
    if (browser && profileLookupKey !== lastProfileLookupKey) {
      lastProfileLookupKey = profileLookupKey;
      loadUserProfileState();
    }
  }

  // ── Filtered objectives ────────────────────────────────────────────────────────
  $: filtered = objectives.filter(s => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      s.prose.toLowerCase().includes(q) ||
      s.tags.some(t => t.toLowerCase().includes(q)) ||
      s.domain.toLowerCase().includes(q)
    );
  });

  // ── Category + Sort pipeline ───────────────────────────────────────────────
  function filterByCategory(list: Objective[], category: string): Objective[] {
    if (category === "all") return list;
    return list.filter(s => s.domain.toLowerCase() === category.toLowerCase());
  }

  function sortObjectives(list: Objective[], sort: string): Objective[] {
    const sorted = [...list];
    switch (sort) {
      case "name": return sorted.sort((a, b) => a.name.localeCompare(b.name));
      case "services": return sorted.sort((a, b) => b.coverages.length - a.coverages.length);
      case "results": return sorted.sort((a, b) => b.resultCount - a.resultCount);
      case "newest": return sorted.reverse();
      default: return sorted;
    }
  }

  // ── Compute which boxIds are subsumed by a higher-reputation objective ───────
  // An objective B is hidden if another objective A references B in extends
  // AND A's reputation >= REPUTATION_THRESHOLD AND A's reputation is strictly
  // greater than B's reputation. The strict-greater check stops a low-rep
  // descendant from masking a higher-rep ancestor (e.g. demo-img-003 rep 13
  // extending demo-img-001 rep 28 would otherwise hide the canonical entry).
  $: hiddenBoxIds = (() => {
    const hidden = new Set<string>();
    const objectiveByBoxId = new Map(objectives.map((s) => [s.id, s] as const));
    for (const objective of objectives) {
      const rep = calculateObjectiveReputation(objective).total;
      if (rep < REPUTATION_THRESHOLD || objective.extends.length === 0) continue;
      for (const refId of objective.extends) {
        const target = objectiveByBoxId.get(refId);
        if (!target) continue;
        const targetRep = calculateObjectiveReputation(target).total;
        if (rep > targetRep) hidden.add(refId);
      }
    }
    return hidden;
  })();

  // Collapse same-named submissions to the highest-reputation instance so the
  // gallery shows the canonical "Image Classification" (etc.) card. The other
  // submissions remain reachable from the objective-detail view via the
  // `siblingObjectives` dropdown, which already lists every concurrent entry with
  // its own reputation badge.
  function pickCanonicalByName(list: Objective[]): Objective[] {
    const byName = new Map<string, Objective>();
    for (const s of list) {
      const current = byName.get(s.name);
      if (!current) {
        byName.set(s.name, s);
        continue;
      }
      const currentRep = calculateObjectiveReputation(current).total;
      const candidateRep = calculateObjectiveReputation(s).total;
      if (candidateRep > currentRep) byName.set(s.name, s);
    }
    return Array.from(byName.values());
  }

  // Apply the minimum-reputation gallery filter on top of search/category.
  // `minErg` is entered by the user in ERG; stored reputation is nanoERG, so we
  // convert before comparing.
  function filterByReputation(list: Objective[], minErg: number): Objective[] {
    if (!minErg || minErg <= 0) return list;
    const minNanoErg = minErg * NANOERG_PER_ERG;
    return list.filter(s => calculateObjectiveReputation(s).total >= minNanoErg);
  }

  $: displayedObjectives = sortObjectives(
    pickCanonicalByName(
      filterByReputation(
        filterByCategory(filtered, activeCategory).filter(s => !hiddenBoxIds.has(s.id)),
        minReputation
      )
    ),
    currentSort
  );
  // Once the user searches, hydrate whichever objectives are actually displayed so
  // their coverage/benchmark/result counts fill in on demand.
  $: if (hasQuery && displayedObjectives.length) ensureHydrated(displayedObjectives);
  $: totalServices = objectives.reduce((sum, s) => sum + s.coverages.length, 0);
  $: totalResults = objectives.reduce((sum, s) => sum + s.resultCount, 0);

  // Gallery counter reconciliation: the StatsBar shows every Objective on-chain, but
  // the listing hides objectives that are nested under a higher-reputation parent
  // (extends) or collapsed as duplicate-named submissions. When no
  // user filter is active, the gap between the two numbers is exactly those
  // hidden entries — surface it so the counts reconcile for the user.
  $: galleryUnfiltered = !searchQuery && activeCategory === "all" && (!minReputation || minReputation <= 0);
  $: hiddenFromListing = Math.max(0, objectives.length - displayedObjectives.length);

  // Track duplicate objective names to flag concurrent submissions. Anyone can post
  // an objective with the same human name as another — the chain doesn't enforce
  // uniqueness — so the UI must surface "this name is claimed by N others" and
  // let users jump between them via the sibling dropdown below.
  $: objectiveNameCounts = objectives.reduce((acc, s) => {
    acc[s.name] = (acc[s.name] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  // Sibling objectives sharing the selected objective's name (excluding itself). Hoisted
  // out of the template so it's recomputed only when objectives/selectedObjective
  // actually change, not on every render of the detail view.
  $: siblingObjectives = selectedObjective
    ? objectives.filter((s) => s.name === selectedObjective!.name && s.id !== selectedObjective!.id)
    : [];

  // The topic of a relation is the same from both sides: it uses the objects of the two
  // objectives in the order of their bytes (see $lib/forumTopic), not a block height.
  // Open the shared relationship discussion for the selected objective and a sibling.
  // Guarded here (not in the template) so the null-narrowing of `selectedObjective`
  // happens in TS rather than via a non-null assertion in a Svelte handler.
  function discussRelationship(sibling: Objective): void {
    if (!selectedObjective) return;
    openForum(
      relationTopicOfObjectives(selectedObjective.id, sibling.id),
      `Relation: ${selectedObjective.name} ↔ ${sibling.name}`
    );
  }

  type RelatedObjectiveDirection = "outgoing" | "incoming" | "both";

  type RelatedObjectiveLink = {
    objective: Objective;
    direction: RelatedObjectiveDirection;
  };

  function relatedObjectiveDirectionLabel(direction: RelatedObjectiveDirection): string {
    switch (direction) {
      case "outgoing":
        return "references";
      case "incoming":
        return "referenced by";
      case "both":
        return "mutual";
    }
  }

  $: relatedObjectives = selectedObjective
    ? (() => {
        const related = new Map<string, RelatedObjectiveLink>();

        const addRelated = (objective: Objective, direction: RelatedObjectiveDirection) => {
          const existing = related.get(objective.id);
          if (!existing) {
            related.set(objective.id, { objective, direction });
            return;
          }
          if (existing.direction !== direction) {
            existing.direction = "both";
          }
        };

        for (const refId of selectedObjective.extends) {
          const match = objectives.find((s) => s.id === refId);
          if (match && match.id !== selectedObjective.id) {
            addRelated(match, "outgoing");
          }
        }

        for (const objective of objectives) {
          if (objective.id === selectedObjective.id) continue;
          if (objective.extends.includes(selectedObjective.id)) {
            addRelated(objective, "incoming");
          }
        }

        return [...related.values()];
      })()
    : [];

  /**
   * Composite score for one service across the objective's full (benchmark × metric)
   * tensor — delegates to scoring.ts so the aggregation rule lives in one place.
   * See the TODO header in scoring.ts for the open Josemi questions on
   * aggregation/normalization.
   */
  function computeServiceCompositeScore(serviceId: string | undefined, objective: Objective): number {
    if (!serviceId) return 0;
    const tensor = buildComparisonTensor(objective);
    const row = tensor.rows.find((r) => r.serviceId === serviceId);
    return row?.composite ?? 0;
  }

  function formatHash(hash: string | undefined): string {
    if (!hash || hash.length <= 16) return hash || '-';
    return `${hash.slice(0, 8)}…${hash.slice(-4)}`;
  }

  // ── Objective deep-link sync ─────────────────────────────────────────────────
  // Keep `?objective=<boxId>` in the URL in sync with the open objective-detail view so
  // an objective page can be shared or refreshed (mirrors the `?profile=` handling).
  // Only pushes a history entry when the param actually changes to avoid
  // duplicate entries (e.g. when resolving an initial deep link).
  function syncObjectiveParam(boxId: string | null): void {
    if (!browser) return;
    const current = new URL(window.location.href);
    const currentParam = current.searchParams.get("objective");
    if (boxId) {
      if (currentParam === boxId) return;
      current.searchParams.set("objective", boxId);
    } else {
      if (!currentParam) return;
      current.searchParams.delete("objective");
    }
    window.history.pushState({}, "", current);
  }

  // ── Select objective with transition ───────────────────────────────────────────
  function selectObjective(objective: Objective) {
    ensureHydrated([objective]); // pull in coverages/benchmarks/results for the detail view
    detailVisible = false;
    selectedObjective = objective;
    detailTab = "benchmarks";
    selectedBenchmarkId = null;
    showCreateBenchmarkForm = false;
    syncObjectiveParam(objective.id);
    setTimeout(() => { detailVisible = true; }, 50);
    if (browser) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function backToGallery() {
    detailVisible = false;
    syncObjectiveParam(null);
    setTimeout(() => { selectedObjective = null; }, 200);
  }

  // ── Fork / Edit objective ──────────────────────────────────────────────────────
  // Pre-populates the Submit form with the selected objective's data and switches view.
  // Adds the original objective's boxId to extends so the new objective references it.
  let prefillRelatedBoxIds: string[] = [];

  function forkObjective(objective: Objective) {
    newObjectiveName = objective.name;
    newObjectiveProse = objective.prose;
    newObjectiveFormal = objective.formal ?? '';
    newObjectiveDomain = objective.domain;
    newObjectiveTags = objective.tags.join(', ');
    prefillRelatedBoxIds = [objective.id];
    relatedObjectiveBoxIds = [objective.id, ...objective.extends];
    // Switch to submit tab, remembering where we came from so the Submit view
    // can offer a "Back to objective" button (Task: modify-objective back-navigation).
    returnToObjective = objective;
    selectedObjective = null;
    syncObjectiveParam(null);
    activeTab = "submit";
    // The submit tab now renders on its own (the objective overlay that was open is
    // closed by clearing selectedObjective above); just reset scroll to the top.
    if (browser) window.scrollTo({ top: 0, behavior: "auto" });
  }

  // Return from the Submit ("Modify Objective") view to the objective detail the user
  // came from. Clears the remembered objective so the button only shows when
  // relevant.
  function backToObjectiveFromSubmit() {
    const objective = returnToObjective;
    returnToObjective = null;
    if (objective) {
      activeTab = "gallery";
      selectObjective(objective);
    }
  }

  // ── Submit new objective ───────────────────────────────────────────────────────
  async function handleSubmitObjective() {
    if (enhancementsRef) {
      validationErrors = enhancementsRef.validate();
      if (Object.keys(validationErrors).length > 0) {
        toasts.error("Please fix the form errors before submitting.");
        return;
      }
    }
    if (!requireProfileForWrite()) { submitError = !$walletConnected ? "Connect your wallet first." : "Create a reputation profile first."; return; }
    if (!newObjectiveName.trim()) { submitError = "Name is required."; validationErrors = { name: "Objective name is required." }; return; }

    let contentSource;
    try {
      contentSource = contentSourceOf(objectiveContentLink, objectiveContentManifest, $reputation_proof);
    } catch (e: any) {
      submitError = e.message;
      toasts.error(e.message);
      return;
    }

    submitting = true;
    submitError = null;
    submitTx = null;
    try {
      const txId = await createObjective({
        name: newObjectiveName.trim(),
        prose: newObjectiveProse.trim(),
        formal: newObjectiveFormal.trim(),
        tags: newObjectiveTags.split(",").map((t) => t.trim()).filter(Boolean),
        domain: newObjectiveDomain.trim(),
        extends: [...relatedObjectiveBoxIds],
        sourceHash: "",
        tokenAmount: 1,
        mainBox: currentMainBox(),
        contentSource,
      });
      submitTx = txId;
      await refreshObjectives();
      toasts.success($demoMode ? "Objective submitted successfully (demo mode)." : "Objective published on-chain.");
      newObjectiveName = '';
      newObjectiveProse = '';
      newObjectiveFormal = '';
      newObjectiveDomain = '';
      newObjectiveTags = '';
      objectiveContentLink = '';
      objectiveContentManifest = false;
      prefillRelatedBoxIds = [];
      relatedObjectiveBoxIds = [];
    } catch (e: any) {
      submitError = e.message || "Submission failed.";
      toasts.error(submitError || "Submission failed.");
    } finally {
      submitting = false;
    }
  }

  // ── Create Benchmark ───────────────────────────────────────────────────────
  async function handleCreateBenchmark() {
    if (!selectedObjective) {
      toasts.error("Select an objective first.");
      return;
    }
    if (!benchmarkName.trim()) {
      toasts.error("Benchmark name is required.");
      return;
    }
    const cleanedMetrics = benchmarkMetrics
      .map((m) => ({ name: m.name.trim(), description: m.description.trim(), unit: m.unit.trim(), higherIsBetter: !!m.higherIsBetter }))
      .filter((m) => m.name);
    if (cleanedMetrics.length === 0) {
      toasts.error("At least one performance metric is required.");
      return;
    }
    const cleanedDescriptors = benchmarkDescriptors
      .map((d) => ({ name: d.name.trim(), description: d.description.trim(), unit: d.unit.trim() }))
      .filter((d) => d.name);
    const missingUnit = [...cleanedMetrics.map((m) => ({ ...m, what: "metric" })), ...cleanedDescriptors.map((d) => ({ ...d, what: "case descriptor" }))].find((x) => !x.unit);
    if (missingUnit) {
      toasts.error(`The ${missingUnit.what} "${missingUnit.name}" needs a unit (for example microsecond or byte).`);
      return;
    }
    if (!requireProfileForWrite()) {
      return;
    }

    let contentSource;
    try {
      contentSource = contentSourceOf(benchmarkContentLink, benchmarkContentManifest, $reputation_proof);
    } catch (e: any) {
      toasts.error(e.message);
      return;
    }

    benchmarkSubmitting = true;
    try {
      await createBenchmarkEntity({
        objectiveId: selectedObjective.id,
        name: benchmarkName.trim(),
        description: benchmarkDescription.trim(),
        caseDescriptors: cleanedDescriptors,
        performanceMetrics: cleanedMetrics,
        sourceHash: benchmarkSourceHash.trim() || undefined,
        mainBox: currentMainBox(),
        contentSource
      });
      await refreshObjectives(selectedObjective.id);
      toasts.success($demoMode ? "Benchmark created (demo mode)." : "Benchmark published on-chain.");
      benchmarkName = "";
      benchmarkDescription = "";
      benchmarkMetrics = [{ name: "", description: "", unit: "", higherIsBetter: true }];
      benchmarkDescriptors = [];
      benchmarkSourceHash = "";
      benchmarkContentLink = "";
      benchmarkContentManifest = false;
      detailTab = "benchmarks";
    } catch (e: any) {
      toasts.error(e?.message || "Benchmark creation failed.");
    } finally {
      benchmarkSubmitting = false;
    }
  }

  // Clear validation errors when fields change
  $: if (newObjectiveName) { delete validationErrors["name"]; validationErrors = validationErrors; }
  $: if (newObjectiveProse) { delete validationErrors["prose"]; validationErrors = validationErrors; }
  $: if (newObjectiveDomain) { delete validationErrors["domain"]; validationErrors = validationErrors; }

  // ── Coverage view helpers ──────────────────────────────────────────────────
  /**
   * Per-benchmark breakdown of a service's results, grouped by descriptor
   * tuple. Each block has:
   *   - benchmark + its descriptor/metric schema
   *   - aggregateMetrics — median across every case (the headline number)
   *   - descriptorRows   — one row per unique caseMeta tuple, with per-metric
   *                        medians at that bucket
   *
   * This is the data the Coverages tab renders so a service's strength on a
   * particular descriptor sub-region (e.g. "fast at small batch, slow at
   * large") is visible, not flattened away.
   */
  interface ServiceBenchmarkBlock {
    benchmark: Benchmark;
    descriptors: { name: string; description?: string }[];
    metrics: { name: string; description?: string; higherIsBetter: boolean }[];
    aggregateMetrics: Array<{
      value: number | null;
      resultsReputation: number;
      caseCount: number;
      resultCount: number;
    }>;
    descriptorRows: Array<{
      caseMeta: number[];
      perMetric: Array<number | null>;
      caseCount: number;
    }>;
  }

  // ── "All cases (median)" expansion state ──────────────────────────────────
  // When a coverage's benchmark has no descriptors we collapse every case into
  // a single median row. Clicking that row expands the individual per-case
  // values so reviewers can audit the aggregate, keyed per (service, benchmark).
  let expandedAllCases: Record<string, boolean> = {};
  function allCasesKey(serviceId: string | undefined, benchmarkId: string): string {
    return `${serviceId ?? ''}::${benchmarkId}`;
  }
  function toggleAllCases(serviceId: string | undefined, benchmarkId: string): void {
    const key = allCasesKey(serviceId, benchmarkId);
    expandedAllCases = { ...expandedAllCases, [key]: !expandedAllCases[key] };
  }
  function collectIndividualCases(
    serviceId: string | undefined,
    benchmark: Benchmark
  ): Array<{ resultId: string; caseIndex: number; metricsValues: Array<number | null>; timestamp?: number }> {
    if (!serviceId) return [];
    const rows: Array<{ resultId: string; caseIndex: number; metricsValues: Array<number | null>; timestamp?: number }> = [];
    for (const r of benchmark.results) {
      if (r.serviceId !== serviceId) continue;
      const data = (r as any).data as Array<{ caseMeta: number[]; metricsValues: number[] }> | undefined;
      if (!Array.isArray(data) || data.length === 0) continue;
      data.forEach((c, i) => {
        rows.push({
          resultId: r.id,
          caseIndex: i,
          metricsValues: c.metricsValues.map((v) => (typeof v === 'number' ? v : null)),
          timestamp: (r as any).timestamp
        });
      });
    }
    return rows;
  }

  function collectServiceResults(
    serviceId: string | undefined,
    objective: Objective
  ): ServiceBenchmarkBlock[] {
    if (!serviceId) return [];
    const blocks: ServiceBenchmarkBlock[] = [];
    for (const bench of objective.benchmarks) {
      const metrics = bench.performanceMetrics ?? [];
      const descriptors = bench.caseDescriptors ?? [];
      if (metrics.length === 0) continue;

      const aggregateMetrics = metrics.map((_m, i) =>
        aggregateMetricForService(bench, serviceId, i)
      );
      // Skip benchmarks the service hasn't touched.
      if (aggregateMetrics.every((a) => a.resultCount === 0)) continue;

      const buckets = bucketByDescriptor(bench).filter((b) => b.serviceValues.has(serviceId));
      const descriptorRows = buckets.map((b) => ({
        caseMeta: b.caseMeta,
        perMetric: b.serviceValues.get(serviceId) ?? Array(metrics.length).fill(null),
        caseCount: b.caseCount
      }));

      blocks.push({
        benchmark: bench,
        descriptors,
        metrics,
        aggregateMetrics,
        descriptorRows
      });
    }
    return blocks;
  }

  /**
   * Comparison view = the full (service × metric-column) tensor.
   * See scoring.ts for column definitions and aggregation rules.
   */
  function buildComparisonMatrix(objective: Objective): ComparisonTensor {
    return buildComparisonTensor(objective);
  }

  onMount(() => {
    if (browser) {
      // Demo mode is URL-only and session-scoped: `?env=demo` (or `?env=dev`)
      // flips it on for this page load. No persistence — reloading without
      // the param goes back to live data (default false in config.ts).
      const url = new URL(window.location.href);
      const env = url.searchParams.get("env");
      if (env === "demo" || env === "dev") demoMode.set(true);
      const initialProfile = url.searchParams.get("profile");
      if (initialProfile) viewedProfileId.set(initialProfile);
      const initialObjective = url.searchParams.get("objective");
      if (initialObjective) pendingObjectiveId = initialObjective;
      const initialNetwork = url.searchParams.get("network");
      if (initialNetwork) {
        viewedNetworkId.set(initialNetwork);
        activeTab = "networks";
      }
      landingId = url.searchParams.get("landing");
      const initialService = url.searchParams.get("service");
      if (initialService) viewedServiceId.set(initialService);
      // Only now that the initial deep-link params have been consumed may the
      // reactive URL-sync touch the address bar — otherwise it runs during init
      // (before this onMount) and strips `?profile=`/`?objective=` before they're read.
      urlSyncEnabled = true;
      loadObjectives();

      // Back/forward button: keep the profile- and objective-detail views in sync
      // with the URL (`?profile=` / `?objective=`).
      const popHandler = () => {
        const params = new URL(window.location.href).searchParams;
        viewedProfileId.set(params.get("profile") || null);
        const nextNetwork = params.get("network");
        viewedNetworkId.set(nextNetwork || null);
        if (nextNetwork) activeTab = "networks";
        viewedServiceId.set(params.get("service") || null);
        landingId = params.get("landing");
        const nextObjective = params.get("objective");
        if (nextObjective) {
          const match = objectives.find((s) => s.id === nextObjective);
          if (match) {
            selectedObjective = match;
            detailVisible = true;
          }
        } else {
          selectedObjective = null;
          detailVisible = false;
        }
      };
      window.addEventListener("popstate", popHandler);

      return () => {
        window.removeEventListener("popstate", popHandler);
      };
    }
  });

  // Mirror the active profile into the URL (`?profile=`) so the view is
  // bookmarkable/shareable and back/forward restores it. This covers BOTH
  // another user's profile (`viewedProfileId`) and the connected user's own
  // Profile tab (`activeTab === "profile"`).
  //
  // While any profile is on screen we also drop a stale `?objective=`: the
  // in-session "back to objective" button is driven by in-memory `returnToObjective`,
  // not the URL, so removing the param means someone opening a shared
  // `?profile=` link just sees the profile — no leftover objective, no dangling
  // back-navigation that only made sense in the original user's session.
  let lastSyncedProfileParam: string | null | undefined = undefined;
  // Enabled at the end of onMount, once initial `?profile=`/`?objective=` deep links
  // have been read — guards against this reactive stripping them during init.
  let urlSyncEnabled = false;
  // Only an explicitly-opened profile-detail overlay is mirrored to `?profile=`.
  // The own-profile section of the single-scroll page is reached by scrolling,
  // so it must NOT push history on every scroll-spy highlight.
  $: desiredProfileParam = $viewedProfileId ?? null;
  $: if (browser && urlSyncEnabled && lastSyncedProfileParam !== desiredProfileParam) {
    const current = new URL(window.location.href);
    const currentParam = current.searchParams.get("profile");
    let changed = false;
    if (desiredProfileParam) {
      if (currentParam !== desiredProfileParam) {
        current.searchParams.set("profile", desiredProfileParam);
        changed = true;
      }
      if (current.searchParams.has("objective")) {
        current.searchParams.delete("objective");
        changed = true;
      }
    } else if (currentParam) {
      current.searchParams.delete("profile");
      changed = true;
    }
    if (changed) window.history.pushState({}, "", current);
    lastSyncedProfileParam = desiredProfileParam;
  }

  // Clear the tab highlight whenever a profile-detail view is open: the
  // profile view renders independently of the tabs (it short-circuits the
  // {#if $viewedProfileId} block), so no tab should appear "active".
  $: if ($viewedProfileId) activeTab = "";

  // Resolve a `?objective=<boxId>` deep link once the gallery has loaded: select the
  // matching objective so a shared link opens straight to its detail view.
  $: if (pendingObjectiveId && objectives.length) {
    const match = objectives.find((s) => s.id === pendingObjectiveId);
    pendingObjectiveId = null;
    if (match) {
      activeTab = "gallery";
      selectObjective(match);
    }
  }

  function closeProfileView(): void {
    viewedProfileId.set(null);
    // Restore the gallery so the main content isn't left blank (activeTab
    // was emptied while the profile view was open).
    activeTab = "gallery";
  }

  // ── Viewed-profile reputation proof ────────────────────────────────────────
  // Clicking a profile opens the SAME proof card the connected
  // user sees for their own profile, but read-only when it isn't theirs. We
  // need that profile's on-chain ReputationProof to render the card; the user's
  // own proof is already in the store, so reuse it when ids match and otherwise
  // fetch by id.
  let viewedProfileProof: ReputationProof | null = null;
  let viewedProfileLoading = false;
  // True when the viewed profile is the connected user's own profile — the only
  // case where the card stays editable.
  $: isOwnViewedProfile = !!$viewedProfileId && $reputation_proof?.token_id === $viewedProfileId;

  $: loadViewedProfileProof($viewedProfileId, $reputation_proof);

  async function loadViewedProfileProof(
    pid: string | null,
    ownProof: ReputationProof | null,
  ): Promise<void> {
    if (!pid) {
      viewedProfileProof = null;
      viewedProfileLoading = false;
      return;
    }
    if (ownProof && ownProof.token_id === pid) {
      viewedProfileProof = ownProof;
      viewedProfileLoading = false;
      return;
    }
    viewedProfileLoading = true;
    viewedProfileProof = null;
    try {
      const proof = await fetchProofById(EXPLORER_API, pid);
      // Guard against a stale response if the user navigated on in the meantime.
      if (pid === $viewedProfileId) viewedProfileProof = proof ?? null;
    } catch {
      if (pid === $viewedProfileId) viewedProfileProof = null;
    } finally {
      if (pid === $viewedProfileId) viewedProfileLoading = false;
    }
  }
</script>

<!-- ── Demo mode topbar ───────────────────────────────────────────────────── -->
{#if $demoMode}
  <div class="demo-bar">
    DEMO MODE — using mock data, no on-chain calls
  </div>
{/if}

<!-- ── Header ─────────────────────────────────────────────────────────────── -->
<header
  class="navbar-container"
  class:navbar-with-demo-bar={$demoMode}
  class:navbar-hidden={navHidden}
>
  <div class="navbar-content">
    <!-- Single-row island header: logo · tabs · wallet/theme. Search now lives
         in the gallery view itself, so the old second-level row is gone. -->
    <div class="navbar-top">
      <a href="/" class="logo-container" on:click|preventDefault={() => openTab("gallery")}>
        <span class="logo-text">Celaut Registry</span>
      </a>

      <!-- Right cluster: nav links + wallet + theme all hug the far-right edge,
           so the row reads logo-left / everything-else-right (space-between). -->
      <div class="navbar-right">
      <!-- Classic header tabs: each selects a route and swaps the main content.
           Order: Search · Networks · How it works · Profile · Submit. -->
      <nav class="navbar-tabs">
        <button
          class="tab-btn"
          class:active={activeTab === "gallery"}
          on:click={() => openTab("gallery")}
        >
          Search
        </button>
        <button
          class="tab-btn"
          class:active={activeTab === "networks"}
          on:click={openNetworksTab}
        >
          Networks
        </button>
        <button
          class="tab-btn"
          class:active={activeTab === "claims"}
          on:click={() => openTab("claims")}
        >
          Claims
        </button>
        <button
          class="tab-btn"
          class:active={activeTab === "howitworks"}
          on:click={() => openTab("howitworks")}
        >
          How it works
        </button>
        <button
          class="tab-btn"
          class:active={activeTab === "profile"}
          on:click={() => openTab("profile")}
        >
          Profile
        </button>
        <button
          class="tab-btn"
          class:active={activeTab === "submit"}
          on:click={() => openTab("submit")}
        >
          Submit
        </button>
      </nav>

      <div class="flex items-center gap-2 navbar-actions">
        <WalletButton explorerUrl={$web_explorer_uri_addr} />
        <Theme />
        <button class="settings-btn" type="button" on:click={() => (settingsOpen = true)} aria-label="Settings" title="Settings">
          <Settings size={16} />
        </button>
      </div>
      </div>
    </div>
  </div>
</header>

<!-- ── Main ────────────────────────────────────────────────────────────────── -->
<main class="main-content">

  {#if $viewedNetworkId}
    <!-- ── Network Definition Page (?network=<box_id|"new">) ─────────────── -->
    <div class="detail-view detail-visible">
      <NetworkPage
        networkId={$viewedNetworkId}
        on:back={() => {
          const ret = $networkPageReturn;
          viewedNetworkId.set(null);
          if (typeof window !== 'undefined') {
            const u = new URL(window.location.href);
            u.searchParams.delete('network');
            window.history.pushState({}, '', u);
          }
          if (ret?.type === 'service' && ret.serviceId) {
            viewedServiceId.set(ret.serviceId);
            if (typeof window !== 'undefined') {
              const u = new URL(window.location.href);
              u.searchParams.set('service', ret.serviceId);
              window.history.pushState({}, '', u);
            }
          } else {
            activeTab = "networks";
          }
        }}
      />
    </div>

  {:else if $viewedServiceId}
    <!-- ── Service Page (?service=<serviceId>) ───────────────────────────── -->
    <div class="detail-view detail-visible">
      <ServicePage
        serviceId={$viewedServiceId}
        {objectives}
        on:back={() => {
          viewedServiceId.set(null);
          if (typeof window !== 'undefined') {
            const u = new URL(window.location.href);
            u.searchParams.delete('service');
            window.history.pushState({}, '', u);
          }
        }}
        on:navigateObjective={(e) => {
          viewedServiceId.set(null);
          if (typeof window !== 'undefined') {
            const u = new URL(window.location.href);
            u.searchParams.delete('service');
            window.history.pushState({}, '', u);
          }
          handleNavigateObjective(e.detail);
        }}
      />
    </div>

  {:else if $viewedProfileId}
    <!-- ── Profile Detail (?profile=<token_id>) ─────────────────────────── -->
    <div class="detail-view detail-visible">
      <div class="detail-container">
        <BackButton label="Close profile" on:click={closeProfileView} />

        <div class="detail-card">
          <div class="flex items-center gap-3 mb-3">
            <ProfileAvatar profileId={$viewedProfileId} size={48} clickable={false} title={`Profile ${$viewedProfileId}`} />
            <div class="min-w-0">
              <h1 class="text-2xl md:text-3xl font-extrabold">
                {isOwnViewedProfile ? "Your Profile" : "Profile"}
              </h1>
              <code class="font-mono text-xs break-all text-muted-foreground">{$viewedProfileId}</code>
            </div>
            {#if !isOwnViewedProfile}
              <span class="profile-readonly-badge" title="You are viewing another profile — actions are disabled.">Read-only</span>
            {/if}
          </div>
        </div>

        <!-- Same proof card the connected user sees, but read-only
             unless this is the user's own profile. Passing the full `objectives`
             list lets the card self-compute the same contributions (objectives,
             benchmarks, services, results) it shows for the own profile. -->
        {#if viewedProfileLoading}
          <div class="detail-card">
            <p class="text-muted-foreground text-sm">Loading reputation profile…</p>
          </div>
        {:else if viewedProfileProof}
          <ProfileDetailsCard
            proof={viewedProfileProof}
            readOnly={!isOwnViewedProfile}
            objectives={objectives}
            on:navigateObjective={(e) => handleNavigateObjective(e.detail)}
          />
        {:else}
          <div class="detail-card">
            <p class="text-muted-foreground text-sm">No on-chain reputation profile could be loaded for this id.</p>
          </div>
        {/if}

      </div>
    </div>

  {:else if landingObjective}
      <ObjectiveLanding
        objective={landingObjective}
        {objectives}
        onBack={() => setLanding(null)}
        onDetails={(objective) => { setLanding(null); selectObjective(objective); }}
        onOpen={openLanding}
        onAddSource={openFileSourceModal}
      />

  {:else if selectedObjective}
      <ObjectiveDetailView
        selectedObjective={selectedObjective}
        {siblingObjectives}
        {relatedObjectives}
        {selectedObjectiveReputation}
        {objectiveSources}
        bind:detailVisible
        bind:detailTab
        bind:selectedBenchmarkId
        bind:shareModalOpen
        bind:showCreateBenchmarkForm
        bind:benchmarkName
        bind:benchmarkDescription
        bind:benchmarkMetrics
        bind:benchmarkDescriptors
        bind:benchmarkSourceHash
        bind:benchmarkContentLink
        bind:benchmarkContentManifest
        bind:benchmarkSubmitting
        bind:expandedAllCases
        {backToGallery}
        {selectObjective}
        {openLanding}
        {forkObjective}
        {discussRelationship}
        {refreshObjectives}
        {openFileSourceModal}
        {handleCreateBenchmark}
        {addBenchmarkMetric}
        {removeBenchmarkMetric}
        {addBenchmarkDescriptor}
        {removeBenchmarkDescriptor}
        {computeRecommendedService}
        {recommendedDownloadPromise}
        {collectServiceResults}
        {computeServiceCompositeScore}
        {toggleAllCases}
        {allCasesKey}
        {collectIndividualCases}
        {buildComparisonMatrix}
        {relatedObjectiveDirectionLabel}
        {copyToClipboard}
        {formatHash}
        goToProfile={() => openTab('profile')}
      />

    {:else if activeTab === "gallery" || activeTab === ""}
      <!-- ══ Search — the only scroll page ═══════════════════════════════════
           Search hero → objectives gallery. How it works is its own header tab now,
           not appended here. Every other route is a classic header tab (below).
           Detail/overlay views above still REPLACE this page when active. -->

      <!-- a. #gallery — full-viewport search hero + the objectives gallery ─────── -->
      <section id="gallery" class:searching={hasQuery}>
        <!-- Google-style landing: only the centered heading + search show until
             the user types a query. When searching, the hero collapses and the
             results grid renders right below it. -->
        <div class="scroll-hero">
          <div class="scroll-hero-inner">
            {#if !hasQuery}
              <h1 class="scroll-hero-title">What objective are you looking for?</h1>
              <p class="scroll-hero-sub">Search any objective, tag or domain. Powered by a decentralized registry.</p>
            {/if}
            <div class="scroll-hero-search">
              <svg class="scroll-hero-search-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
              <input
                type="text"
                bind:value={searchQuery}
                placeholder="Search objectives..."
                class="scroll-hero-input"
                aria-label="Search objectives"
                on:keydown={(e) => { if (e.key === 'Enter') submitHeroSearch(); }}
              />
              <button class="scroll-hero-submit" type="button" on:click={submitHeroSearch} aria-label="Search objectives" title="Search">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
                </svg>
              </button>
            </div>
          </div>
        </div>

      {#if hasQuery}
      <div id="objectives-section" class="container mx-auto px-8 pb-8">
        <!-- Results view — progressive disclosure. By default the results view
             is just [ N results ] + a single subtle "Filters" control + cards.
             ALL secondary controls (category facets, sort, min-reputation,
             refresh) live behind the Filters disclosure so the default view
             stays calm and search-first. -->
        <div class="gallery-toolbar">
          <p class="gallery-count">
            {#if galleryUnfiltered && hiddenFromListing > 0}
              <span>{displayedObjectives.length} of {objectives.length} objective{objectives.length !== 1 ? "s" : ""} shown</span>
              <InfoTip title="Why fewer cards than the total?">
                <p>The counter above shows every <strong>Objective registered on-chain</strong> ({objectives.length}). The gallery lists <strong>{displayedObjectives.length}</strong> of them.</p>
                <p>The other {hiddenFromListing} {hiddenFromListing === 1 ? "is" : "are"} hidden because they're <strong>nested under a parent objective</strong> (a higher-reputation objective that extends them) or are duplicate-named submissions collapsed to their canonical entry. Open an objective to reach its nested and sibling objectives.</p>
              </InfoTip>
            {:else}
              <span>
                {displayedObjectives.length} result{displayedObjectives.length !== 1 ? "s" : ""}
              </span>
            {/if}
          </p>
          <div class="flex items-center gap-2">
            <button
              class="filters-toggle"
              class:filters-toggle-active={showAdvancedFilters || activeFilterCount > 0}
              on:click={() => (showAdvancedFilters = !showAdvancedFilters)}
              aria-expanded={showAdvancedFilters}
              title="Filters"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>
              Filters{#if activeFilterCount > 0}<span class="filters-badge">{activeFilterCount}</span>{/if}
            </button>
          </div>
        </div>

        {#if showAdvancedFilters}
          <div class="gallery-advanced gallery-advanced-panel">
            <!-- Category — moved behind the disclosure (no longer a primary
                 inline facet on the default results view). -->
            <CategoryFilter {activeCategory} {objectives} on:filter={(e) => { activeCategory = e.detail; }} />
            <div class="gallery-advanced-row">
              <div class="gallery-advanced-control">
                <span class="gallery-advanced-label">Sort</span>
                <SortDropdown {currentSort} on:sort={(e) => { currentSort = e.detail; }} />
              </div>
              <label class="gallery-minrep">
                <span class="gallery-minrep-label">Min reputation</span>
                <span class="gallery-minrep-field">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    bind:value={minReputation}
                    class="gallery-minrep-input"
                    aria-label="Minimum reputation in ERGs"
                  />
                  <span class="gallery-minrep-suffix">ERGs</span>
                </span>
              </label>
              <button class="refresh-btn" on:click={loadObjectives}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21.5 2v6h-6M2.5 22v-6h6"/><path d="M22 12A10 10 0 0 0 3.25 7.25M2 12a10 10 0 0 0 18.75 4.75"/></svg>
                Refresh
              </button>
            </div>
          </div>
        {/if}

        {#if loading}
          <div class="objectives-grid">
            {#each [0, 1, 2, 3, 4, 5] as i}
              <SkeletonCard index={i} />
            {/each}
          </div>
        {:else if error}
          <div class="empty-state">
            <div class="empty-state-icon">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
            </div>
            <p class="text-lg font-semibold">Couldn't load objectives</p>
            <p class="text-sm text-muted-foreground mt-1">{error}</p>
            <button class="refresh-btn mt-3" on:click={loadObjectives}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21.5 2v6h-6M2.5 22v-6h6"/><path d="M22 12A10 10 0 0 0 3.25 7.25M2 12a10 10 0 0 0 18.75 4.75"/></svg>
              Retry
            </button>
          </div>
        {:else if displayedObjectives.length === 0}
          <div class="empty-state">
            <div class="empty-state-icon">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
            </div>
            <p class="text-lg font-semibold">No objectives found</p>
            {#if searchQuery || activeCategory !== "all" || minReputation > 0}
              <p class="text-sm text-muted-foreground mt-1">Try a different search term, category, or lower the minimum reputation.</p>
            {:else}
              <p class="text-sm text-muted-foreground mt-1">Be the first to submit an objective!</p>
            {/if}
          </div>
        {:else}
          <div class="objectives-grid">
            {#each displayedObjectives as objective, i (objective.id)}
              <ObjectiveCard
                name={objective.name}
                prose={objective.prose}
                tags={objective.tags}
                domain={objective.domain}
                profileId={objective.profileId}
                index={i}
                on:click={() => selectObjective(objective)}
              />
            {/each}
          </div>
        {/if}
      </div>
      {/if}
      </section>

    {:else if activeTab === "networks"}
      <!-- ── Networks tab — decentralized network definitions (browse list) ──── -->
      <section class="container mx-auto px-8 py-8">
        <NetworkPage networkId="browse" on:back={() => openTab("gallery")} />
      </section>

    {:else if activeTab === "claims"}
      <!-- ── Claims tab — synonym and subset claims about descriptors ────────── -->
      <section class="container mx-auto px-8 py-8">
        <ClaimsPage />
      </section>

    {:else if activeTab === "howitworks"}
      <!-- ── How it works tab ─────────────────────────────────────────────────── -->
      <section class="container mx-auto px-8 py-8">
        <HowItWorks />
      </section>

    {:else if activeTab === "profile"}
      <!-- ── Profile tab — reputation profile (loads reactively on wallet change) -->
      <section class="container mx-auto px-8 py-8">
        <div class="w-full">
          <div class="submit-header">
            <div class="submit-header-titlerow">
              <div class="submit-header-avatar">
                <ProfileAvatar profileId={$reputation_proof?.token_id} size={48} clickable={false} title="Your profile" />
              </div>
              <h2 class="text-2xl md:text-3xl font-extrabold">Reputation Profile</h2>
            </div>
            <p class="text-muted-foreground text-sm">
              Your on-chain reputation profile. Required before publishing objectives, adding a service solution, or submitting benchmarks.
            </p>
          </div>

          {#if $demoMode}
            <div class="submit-connect-card">
              <p class="text-muted-foreground">Profile management is only available in live mode. Switch off demo mode to connect a wallet and create a reputation profile.</p>
            </div>
          {:else if !$walletConnected}
            <div class="submit-connect-card">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="text-muted-foreground mb-3">
                <rect x="2" y="6" width="20" height="12" rx="2"/><path d="M22 10H2"/><path d="M6 14h.01M10 14h.01"/>
              </svg>
              <p class="text-muted-foreground mb-4">Connect your wallet to view or create a reputation profile.</p>
              <WalletButton explorerUrl={$web_explorer_uri_addr} />
            </div>
          {:else if profileLoading}
            <div class="submit-connect-card">
              <p class="text-muted-foreground">Loading reputation profile…</p>
            </div>
          {:else if !$reputation_proof}
            <div class="submit-connect-card">
              <p class="text-muted-foreground mb-3">This wallet does not have a reputation profile yet. Create one to start publishing on-chain (optionally sacrifice ERG to seed reputation).</p>
              <div class="w-full grid gap-3" style="max-width: 28rem;">
                <div class="form-group">
                  <label class="form-label" for="profile-tab-sacrifice">Optional ERG sacrifice</label>
                  <input id="profile-tab-sacrifice" class="form-input" bind:value={profileSacrificeErg} type="number" min="0" step="0.001" placeholder="0" />
                </div>
                <button class="submit-btn" type="button" disabled={createProfileSubmitting || profileLoading} on:click={handleCreateProfile}>
                  {#if createProfileSubmitting}
                    <div class="submit-spinner"></div>
                    Creating profile...
                  {:else}
                    Create Reputation Profile
                  {/if}
                </button>
              </div>
              {#if profileError}<p class="field-error-msg mt-3">{profileError}</p>{/if}
              {#if profileCreateTx}<p class="text-xs mt-3 break-all">Tx: {profileCreateTx}</p>{/if}
            </div>
          {:else}
            <ProfileDetailsCard
              proof={$reputation_proof}
              profiles={userProfiles}
              activeProfileId={$reputation_proof?.token_id}
              objectives={objectives}
              on:burn={openBurnModal}
              on:updateProfileData={(e) => handleUpdateProfileData(e.detail.data)}
              on:createProfile={openNewProfileModal}
              on:selectProfile={(e) => handleSelectProfile(e.detail)}
              on:navigateObjective={(e) => handleNavigateObjective(e.detail)}
            />
          {/if}
        </div>
      </section>

    {:else if activeTab === "submit"}
      <!-- ── Submit tab — publish a new objective on-chain ────────────────────────── -->
      <section class="container mx-auto px-8 py-8">
        <div class="w-full">
          {#if returnToObjective}
            <!-- Return to the objective detail this Submit view was opened from
                 ("Modify Objective" → back navigation, matching the profile view). -->
            <BackButton label="Back to {returnToObjective.name}" on:click={backToObjectiveFromSubmit} />
          {/if}
          <div class="submit-header">
            <h2 class="text-2xl md:text-3xl font-extrabold mb-1">Submit an Objective</h2>
            <p class="text-muted-foreground text-sm">
              Objectives are published on-chain as Reputation Boxes. Connect your wallet to sign.
            </p>
          </div>

          {#if !$demoMode && !$walletConnected}
            <div class="submit-connect-card">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="text-muted-foreground mb-3">
                <rect x="2" y="6" width="20" height="12" rx="2"/><path d="M22 10H2"/><path d="M6 14h.01M10 14h.01"/>
              </svg>
              <p class="text-muted-foreground mb-4">Connect your wallet to submit an objective.</p>
              <WalletButton explorerUrl={$web_explorer_uri_addr} />
            </div>
          {:else if !$demoMode && !$reputation_proof}
            <div class="submit-connect-card">
              <p class="text-muted-foreground mb-4">You need a reputation profile before publishing on-chain. Create one in the <button type="button" class="link-btn" on:click={() => openTab('profile')}>Profile section</button>.</p>
            </div>
          {:else}
            <form on:submit|preventDefault={handleSubmitObjective} class="submit-form">
              <div class="form-group">
                <label class="form-label" for="objective-name">Name <span class="text-red-500">*</span></label>
                <input id="objective-name" class="form-input" class:form-input-error={validationErrors["name"]} bind:value={newObjectiveName} placeholder="e.g. Optimal XAU/BTC Performance" required />
                {#if validationErrors["name"]}
                  <p class="field-error-msg">{validationErrors["name"]}</p>
                {/if}
              </div>
              <div class="form-group">
                <label class="form-label" for="objective-prose">Description</label>
                <textarea id="objective-prose" class="form-input form-textarea" class:form-input-error={validationErrors["prose"]} bind:value={newObjectiveProse} placeholder="What problem does this objective solve?"></textarea>
                {#if validationErrors["prose"]}
                  <p class="field-error-msg">{validationErrors["prose"]}</p>
                {/if}
              </div>
              <div class="form-group">
                <label class="form-label" for="objective-formal">Formal specification <span class="text-muted-foreground font-normal text-xs">(required: the objective id is the id of the formal)</span></label>
                <FormalSpecEditor id="objective-formal" bind:value={newObjectiveFormal} schema={null} />
              </div>
              <div class="form-group">
                <label class="form-label" for="objective-domain">Domain</label>
                <input id="objective-domain" class="form-input" class:form-input-error={validationErrors["domain"]} bind:value={newObjectiveDomain} placeholder="e.g. finance, infrastructure, nlp" />
                {#if validationErrors["domain"]}
                  <p class="field-error-msg">{validationErrors["domain"]}</p>
                {/if}
              </div>
              <div class="form-group">
                <label class="form-label" for="objective-tags">Tags <span class="text-muted-foreground font-normal text-xs">(comma-separated)</span></label>
                <input id="objective-tags" class="form-input" bind:value={newObjectiveTags} placeholder="trading, gold, bitcoin" />
              </div>
              <div class="form-group">
                <ContentLinkField id="objective-content-link" bind:link={objectiveContentLink} bind:manifest={objectiveContentManifest} label="Link to the content (optional, for an objective of more than 2048 bytes)" />
              </div>

              <SubmitFormEnhancements
                bind:this={enhancementsRef}
                {objectives}
                name={newObjectiveName}
                prose={newObjectiveProse}
                domain={newObjectiveDomain}
                tags={newObjectiveTags}
                errors={validationErrors}
                {prefillRelatedBoxIds}
                on:relatedChange={(event) => relatedObjectiveBoxIds = event.detail}
              />

              <button type="submit" class="submit-btn" disabled={submitting}>
                {#if submitting}
                  <div class="submit-spinner"></div>
                  Publishing...
                {:else}
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>
                  </svg>
                  Publish Objective On-Chain
                {/if}
              </button>
            </form>

            {#if submitTx}
              <div class="submit-success">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>
                </svg>
                <div>
                  <p class="font-semibold">Objective submitted!</p>
                  <a href={`https://explorer.ergoplatform.com/en/transactions/${submitTx}`} target="_blank" rel="noopener noreferrer" class="text-sm break-all" style="color: hsl(var(--primary));">{submitTx}</a>
                </div>
              </div>
            {/if}
            {#if submitError}
              <div class="submit-warning">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
                </svg>
                <span>{submitError}</span>
              </div>
            {/if}
          {/if}
        </div>
      </section>
    {/if}

  {#if !$demoMode && $walletConnected && profileLoading && activeTab !== "profile"}
    <div class="container mx-auto px-8 pb-4">
      <p class="text-sm text-muted-foreground">Loading reputation profile...</p>
    </div>
  {/if}
</main>

<!-- ── Footer ─────────────────────────────────────────────────────────────── -->
<FooterComponent />

<!-- ── Toast Notifications ──────────────────────────────────────────────── -->
<Toast />

<!-- ── Single Forum side-rail (every dialogue button funnels here) ────── -->
<ForumSidebar />
<SettingsModal bind:open={settingsOpen} />

<!-- ── File Source Creation Modal ──────────────────────────────────────── -->
{#if showFileSourceModal}
  <!-- svelte-ignore a11y-click-events-have-key-events -->
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div class="file-source-modal-backdrop" use:portal on:click={() => showFileSourceModal = false}>
    <div class="file-source-modal-content file-source-modal-content--wide" on:click|stopPropagation>
      <div class="file-source-modal-header">
        <h3 class="text-lg font-semibold">Register Download Source</h3>
        <button class="file-source-modal-close" on:click={() => showFileSourceModal = false}>✕</button>
      </div>
      <FileSourceCreation
        profile={$reputation_proof}
        explorerUri={$explorer_uri}
        source_explorer_url={$source_explorer_url}
        onSourceAdded={handleFileSourceAdded}
        hash={writable(modalFileHash)}
      />
    </div>
  </div>
{/if}

<!-- ── Burn More ERG modal ─────────────────────────────────────────────── -->
{#if showBurnModal}
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
  <div class="file-source-modal-backdrop" use:portal on:click={() => (showBurnModal = false)}>
    <div class="file-source-modal-content" on:click|stopPropagation>
      <div class="file-source-modal-header">
        <h3 class="text-lg font-semibold">Burn ERG to your profile</h3>
        <button class="file-source-modal-close" on:click={() => (showBurnModal = false)}>✕</button>
      </div>
      <p class="text-sm text-muted-foreground mb-4">Sacrificed ERG is permanently burned into your reputation profile, raising its reputation. This cannot be undone.</p>
      <div class="form-group">
        <label class="form-label" for="burn-erg">ERG to burn</label>
        <input id="burn-erg" class="form-input" type="number" min="0" step="0.001" placeholder="0.000" bind:value={burnErgAmount} />
      </div>
      <button class="submit-btn mt-4" type="button" disabled={burnSubmitting} on:click={submitBurn}>
        {#if burnSubmitting}<div class="submit-spinner"></div>Burning…{:else}Burn ERG{/if}
      </button>
    </div>
  </div>
{/if}

<!-- ── New reputation profile modal ────────────────────────────────────── -->
{#if showNewProfileModal}
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
  <div class="file-source-modal-backdrop" use:portal on:click={() => (showNewProfileModal = false)}>
    <div class="file-source-modal-content" on:click|stopPropagation>
      <div class="file-source-modal-header">
        <h3 class="text-lg font-semibold">Create a new profile</h3>
        <button class="file-source-modal-close" on:click={() => (showNewProfileModal = false)}>✕</button>
      </div>
      <p class="text-sm text-muted-foreground mb-4">Mint an additional reputation profile (a new reputation token). You can optionally burn ERG into it at creation to seed its reputation.</p>
      <div class="form-group">
        <label class="form-label" for="new-profile-sacrifice">Optional ERG sacrifice</label>
        <input id="new-profile-sacrifice" class="form-input" type="number" min="0" step="0.001" placeholder="0" bind:value={newProfileSacrifice} />
      </div>
      <button class="submit-btn mt-4" type="button" disabled={newProfileSubmitting} on:click={submitNewProfile}>
        {#if newProfileSubmitting}<div class="submit-spinner"></div>Creating…{:else}Create profile{/if}
      </button>
    </div>
  </div>
{/if}

<WalletAddressChangeHandler />

<style lang="postcss">
  :global(body) {
    background-color: hsl(var(--background));
  }

  /* ── Navbar (minimal, Google-style) ─────────────────────────────────────
     A thin, borderless, shadowless header that reads as part of the page
     background rather than a separate floating element. It still hides on
     scroll-down and reveals on scroll-up (see the scroll handler in onMount).
     No pill, no border, no box-shadow, no bottom divider — light + integrated. */
  .navbar-container {
    @apply sticky top-0 z-50 w-full;
    /* Flush with the page: same solid colour as the body background so there is
       no distinct "bar" tint — it just reads as the top of the page while still
       cleanly covering content that scrolls beneath it. */
    background-color: hsl(var(--background));
    transition: transform 200ms ease, opacity 200ms ease;
  }

  .navbar-hidden {
    transform: translateY(-100%);
    opacity: 0;
  }

  .navbar-content {
    /* Tighter side padding so the logo hugs the far-left corner and the
       wallet/theme cluster hugs the far-right corner. */
    @apply flex flex-col px-4;
    max-width: 1280px;
    margin: 0 auto;
    width: 100%;
  }

  /* Corner-anchored single row: logo far-left, nav + wallet + theme far-right. */
  .navbar-top {
    @apply flex items-center justify-between gap-4 w-full;
    min-height: 3rem;
  }

  /* Nav + actions hug the right edge together. */
  .navbar-right {
    @apply flex items-center gap-4;
    min-width: 0;
  }

  .navbar-tabs {
    @apply flex items-center gap-1;
  }

  .logo-container {
    @apply flex items-center gap-2 text-foreground no-underline whitespace-nowrap;
  }

  .logo-text {
    @apply text-lg font-semibold tracking-tight leading-none;
    font-family: var(--font-heading);
  }

  /* ── Demo mode topbar ─────────────────────────────────────────────── */
  .demo-bar {
    @apply fixed top-0 left-0 right-0 z-50 text-center text-xs font-bold py-1 px-4 shadow-sm;
    background: hsl(45 95% 55% / 0.95);
    color: hsl(0 0% 10%);
    backdrop-filter: blur(4px);
  }
  .navbar-with-demo-bar {
    margin-top: 1.5rem;
  }

  .search-input {
    @apply w-full pl-9 pr-4 py-2 rounded-lg text-sm transition-all duration-200;
    background: hsl(var(--muted) / 0.5);
    border: 1px solid hsl(var(--border));
    color: hsl(var(--foreground));
  }
  .search-input::placeholder {
    color: hsl(var(--muted-foreground));
  }
  .search-input:focus {
    @apply outline-none;
    background: hsl(var(--background));
    border-color: hsl(var(--foreground) / 0.3);
    box-shadow: 0 0 0 3px hsl(var(--foreground) / 0.06);
  }

  /* ── Tabs (discreet, text-only) ─────────────────────────────────────────
     Quiet, low-weight nav links — muted colour, lighter weight, small size,
     no active pill or heavy underline. Hover/active just lift the colour a
     touch so the header stays calm and borderless. */
  .tab-btn {
    @apply flex items-center py-1.5 px-2.5 text-sm font-normal text-muted-foreground transition-colors duration-150 rounded-md;
  }
  .tab-btn.active {
    @apply font-medium;
    color: hsl(var(--foreground));
  }
  .tab-btn:hover:not(.active) {
    color: hsl(var(--foreground) / 0.85);
  }

  /* ── Right-side actions (wallet + theme) sized for the thin header ─────── */
  .navbar-actions :global(.theme-toggle-motion) :global(button) {
    height: 2rem;
    width: 2rem;
  }
  .settings-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border-radius: 999px;
    border: 1px solid hsl(var(--border));
    cursor: pointer;
  }
  .navbar-actions :global(.theme-toggle-motion) :global(svg) {
    height: 1rem;
    width: 1rem;
  }

  /* ── Mobile header: keep logo + wallet + theme on a compact row 1, tabs on
       row 2 ─────────────────────────────────────────────────────────────────
     The Connect Wallet button ships at a full h-10 pill with generous padding
     and the label "Connect Wallet" (whitespace-nowrap). At ~390px that made
     row 1 too wide, so the wallet/theme group wrapped BELOW the logo, adding a
     whole extra button-row of height (the "header too tall on mobile" bug).

     Fix: shrink the wallet button (and theme toggle) on phones so logo +
     wallet + theme fit on ONE row, and let the logo flex/truncate rather than
     force overflow. The tabs still drop to their own full-width scroll row.
     Only the tabs row is allowed to wrap. */
  @media (max-width: 640px) {
    .navbar-content {
      /* Push logo/actions right into the phone's corners. */
      @apply px-3;
      /* Clip so a wide row never stretches past the viewport; the tabs row
         scrolls via its own overflow-x below. */
      overflow: hidden;
    }
    /* Row 1 (logo · wallet · theme) stays on a single compact line; the tabs
       drop to their own full-width scroll row below.

       `.navbar-right` collapses to `display: contents` on mobile so its
       children (tabs + actions) become direct flex items of `.navbar-top`.
       That flattens the previously-nested wrap — the old version wrapped the
       tabs INSIDE navbar-right, which let the wallet/theme cluster overflow and
       get clipped on narrow phones (iPhone SE). Now navbar-top lays out three
       items directly: logo (left) · actions (right) · tabs (full-width row 2). */
    .navbar-top {
      @apply flex-wrap gap-2;
      row-gap: 0.5rem;
      min-width: 0;
      min-height: 0;
      padding-block: 0.5rem;
    }
    .navbar-right {
      display: contents;
    }
    .logo-container {
      /* Let the logo shrink/truncate so a long wallet button never forces the
         wallet/theme group to wrap onto a second line. */
      min-width: 0;
      flex: 0 1 auto;
      overflow: hidden;
    }
    .logo-text {
      @apply text-base;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    /* Wallet + theme group hugs the right edge on row 1 and never shrinks. */
    .navbar-actions {
      gap: 0.375rem;
      flex: 0 0 auto;
      order: 1;
      margin-left: auto;
    }
    /* Compact the Connect Wallet button: shorter height, tighter padding, and a
       smaller label so it stops inflating the header height on phones. Applies
       to both the disconnected ("Connect Wallet") and connected states. */
    :global(.wallet-connect-button),
    :global(.wallet-connected-button) {
      height: 2rem !important;
      padding: 0 0.75rem !important;
      font-size: 0.8125rem !important;
    }
    .navbar-tabs {
      order: 2;
      flex: 1 0 100%;
      justify-content: flex-start;
      gap: 0.25rem;
      overflow-x: auto;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
    }
    .navbar-tabs::-webkit-scrollbar {
      display: none;
    }
    .tab-btn {
      @apply py-1 px-2 text-sm;
      flex: 0 0 auto;
      white-space: nowrap;
    }
  }

  /* ── Main content ───────────────────────────────────────────────────── */
  .main-content {
    /* pb-12 (3rem) reserves space for the fixed page-footer (h-12 = 3rem) so
       trailing content isn't hidden behind it. */
    @apply min-h-[60vh] pb-12;
  }

  /* ── Full-viewport search hero (single-scroll landing) ──────────────────
     The first screen is ONLY the centered heading + search. min-height:100vh
     guarantees the gallery/filters/cards below it start under the fold. */
  .scroll-hero {
    @apply flex flex-col items-center justify-center text-center px-4;
    min-height: 100vh;
  }

  /* Search-first collapse: once the user types a query the hero pins to the top
     (Google-after-search). The heading disappears entirely (removed from the DOM
     above) and the search box animates up so results sit right under it. */
  #gallery.searching .scroll-hero {
    @apply pt-6 pb-4;
    min-height: auto;
    justify-content: flex-start;
  }
  #gallery.searching .scroll-hero-inner {
    margin-top: 0;
    /* Keep the pinned bar horizontally centred (like the empty state), just
       anchored near the top instead of the viewport middle. The constrained
       max-width + centred items line the search box up with the centred
       results/cards column below it. */
    align-items: center;
  }
  #gallery.searching .scroll-hero-search {
    max-width: 40rem;
  }

  .scroll-hero-inner {
    @apply w-full flex flex-col items-center;
    max-width: 42rem;
    /* Nudge the block up slightly so it reads as optically centred beneath the
       floating header rather than mathematically centred. */
    margin-top: -3rem;
    /* Smoothly animate the collapse from centred hero → pinned top bar. */
    transition: margin-top 0.3s ease, max-width 0.3s ease;
  }

  .scroll-hero-title {
    @apply text-3xl md:text-5xl font-extrabold leading-tight mb-3;
    letter-spacing: -0.03em;
  }

  .scroll-hero-sub {
    @apply text-sm md:text-base text-muted-foreground mb-8 leading-relaxed;
    font-family: var(--font-body);
    max-width: 32rem;
  }

  .scroll-hero-search {
    @apply relative w-full flex items-center;
    max-width: 40rem;
  }

  .scroll-hero-search-icon {
    @apply absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground w-5 h-5 pointer-events-none;
  }

  .scroll-hero-input {
    @apply w-full rounded-full text-base transition-all duration-200;
    padding: 0.95rem 3.5rem 0.95rem 3rem;
    background: hsl(var(--muted) / 0.5);
    border: 1px solid hsl(var(--border));
    color: hsl(var(--foreground));
  }
  .scroll-hero-input::placeholder {
    color: hsl(var(--muted-foreground));
  }
  .scroll-hero-input:focus {
    @apply outline-none;
    background: hsl(var(--background));
    border-color: hsl(var(--foreground) / 0.3);
    box-shadow: 0 0 0 4px hsl(var(--foreground) / 0.06);
  }

  .scroll-hero-submit {
    @apply absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded-full transition-all duration-200;
    width: 2.5rem;
    height: 2.5rem;
    background: hsl(var(--primary));
    color: hsl(var(--primary-foreground));
    cursor: pointer;
  }
  .scroll-hero-submit:hover {
    filter: brightness(1.08);
  }

  /* ── Gallery ────────────────────────────────────────────────────────── */
  /* Compact results toolbar: result count on the left, sort + Filters on the
     right. Minimal chrome — no heavy title bar or duplicate search box. */
  .gallery-toolbar {
    @apply flex items-center justify-between gap-3 mb-5 flex-wrap;
  }

  .gallery-count {
    @apply text-sm text-muted-foreground inline-flex items-center gap-1 flex-wrap;
  }

  /* Small "Filters" disclosure that reveals secondary options on demand. */
  .filters-toggle {
    @apply inline-flex items-center gap-1.5 text-sm text-muted-foreground px-3 py-1.5 rounded-lg transition-all duration-200;
    border: 1px solid transparent;
  }
  .filters-toggle:hover {
    @apply text-foreground;
    background: hsl(var(--muted) / 0.5);
  }
  .filters-toggle-active {
    @apply text-foreground;
    border-color: hsl(var(--border));
    background: hsl(var(--muted) / 0.5);
  }
  .filters-badge {
    @apply ml-1 inline-flex items-center justify-center text-xs font-semibold rounded-full;
    min-width: 1.1rem;
    height: 1.1rem;
    padding: 0 0.3rem;
    background: hsl(var(--primary));
    color: hsl(var(--primary-foreground));
  }

  /* Secondary-filter drawer, revealed by the Filters toggle. */
  .gallery-advanced {
    @apply flex items-center gap-3 mb-6 flex-wrap pb-4 border-b;
    border-bottom-color: hsl(var(--border) / 0.5);
  }
  /* Disclosure panel that holds ALL secondary controls (category, sort,
     min-reputation, refresh) — stacked so it reads as one calm group. */
  .gallery-advanced-panel {
    @apply flex-col items-stretch;
  }
  .gallery-advanced-row {
    @apply flex items-center gap-4 flex-wrap;
  }
  .gallery-advanced-control {
    @apply flex items-center gap-2 text-sm text-muted-foreground;
  }
  .gallery-advanced-label {
    @apply whitespace-nowrap;
  }
  .gallery-minrep {
    @apply flex items-center gap-2 text-sm text-muted-foreground;
  }
  .gallery-minrep-label {
    @apply whitespace-nowrap;
  }
  .gallery-minrep-field {
    @apply relative inline-flex items-center;
  }
  .gallery-minrep-input {
    @apply w-28 pl-2.5 pr-12 py-2 rounded-lg text-sm;
    background: hsl(var(--muted) / 0.5);
    border: 1px solid hsl(var(--border));
    color: hsl(var(--foreground));
  }
  .gallery-minrep-input:focus {
    @apply outline-none;
    background: hsl(var(--background));
    border-color: hsl(var(--foreground) / 0.3);
    box-shadow: 0 0 0 3px hsl(var(--foreground) / 0.06);
  }
  .gallery-minrep-suffix {
    @apply absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none;
  }

  .refresh-btn {
    @apply flex items-center gap-1.5 text-sm text-muted-foreground px-3 py-1.5 rounded-lg transition-all duration-200;
  }
  .refresh-btn:hover {
    @apply text-foreground;
    background: hsl(var(--muted) / 0.5);
  }

  .objectives-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 1.25rem;
  }

  @media (min-width: 1200px) {
    .objectives-grid {
      grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
    }
  }

  .empty-state {
    @apply text-center py-24 flex flex-col items-center;
  }

  .empty-state-icon {
    @apply flex items-center justify-center w-16 h-16 rounded-2xl mb-4 text-muted-foreground;
    background: hsl(var(--muted) / 0.5);
  }

  /* ── Detail view ────────────────────────────────────────────────────── */
  /* Match the Objectives Gallery width: use the same Tailwind `container` so the
     objective- and profile-detail views span exactly as wide as the gallery
     across every breakpoint. */
  .detail-view {
    @apply container mx-auto px-8 py-8;
    opacity: 0;
    transform: translateX(12px);
    transition: opacity 0.4s ease, transform 0.4s ease;
  }

  .detail-visible {
    opacity: 1;
    transform: translateX(0);
  }

  .detail-container {
    width: 100%;
  }

  .detail-card {
    @apply rounded-xl border p-6 mb-6;
    background: hsl(var(--card));
    border-color: hsl(var(--border));
  }

  .detail-domain-badge {
    @apply inline-flex items-center px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider;
    background: hsl(var(--muted));
    color: hsl(var(--muted-foreground));
  }

  .detail-header-actions {
    @apply inline-flex items-center gap-2;
  }
  .fork-objective-btn,
  .share-objective-btn {
    @apply inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200;
    background: hsl(var(--muted) / 0.5);
    border: 1px solid hsl(var(--border));
    color: hsl(var(--muted-foreground));
    cursor: pointer;
  }
  .fork-objective-btn:hover,
  .share-objective-btn:hover {
    background: hsl(var(--muted));
    color: hsl(var(--foreground));
    border-color: hsl(var(--foreground) / 0.2);
  }

  .detail-reputation-badge {
    @apply inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-bold;
    background: hsl(45 90% 50% / 0.15);
    color: hsl(45 80% 35%);
  }
  :global(.dark) .detail-reputation-badge {
    background: hsl(45 90% 50% / 0.12);
    color: hsl(45 80% 70%);
  }

  .detail-reputation-label {
    @apply text-xs font-medium opacity-75 ml-0.5;
  }

  .detail-tag {
    @apply px-3 py-1 rounded-lg text-xs font-medium;
    background: hsl(var(--muted));
    color: hsl(var(--muted-foreground));
  }

  /* On-chain identifiers folded into the main card (replaces the old box). */
  .detail-meta-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem 1.5rem;
    padding-top: 0.875rem;
    border-top: 1px solid hsl(var(--border) / 0.6);
    font-size: 0.75rem;
  }

  .detail-meta-item {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  /* Creator sits on its own row at the bottom of the meta block. */
  .detail-meta-creator {
    flex-basis: 100%;
  }

  /* Category glyph next to the objective title (replaces the old profile avatar). */
  .detail-category-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .detail-meta-label {
    color: hsl(var(--muted-foreground));
    font-weight: 500;
    white-space: nowrap;
  }

  .detail-meta-value {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.7rem;
    color: hsl(var(--foreground));
    max-width: 22rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .detail-meta-copy {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 0.25rem;
    border: none;
    background: none;
    color: hsl(var(--muted-foreground));
    cursor: pointer;
    transition: color 0.15s;
  }

  .detail-meta-copy:hover {
    color: hsl(var(--foreground));
  }

  /* ── Detail sub-tabs ─────────────────────────────────────────────── */
  .detail-tabs {
    display: flex;
    gap: 0.25rem;
    margin-bottom: 1.5rem;
    border-bottom: 1px solid hsl(var(--border));
    padding-bottom: 0;
  }

  .detail-tab-btn {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 1rem;
    font-size: 0.875rem;
    font-weight: 500;
    color: hsl(var(--muted-foreground));
    border-bottom: 2px solid transparent;
    cursor: pointer;
    transition: all 0.15s;
    background: none;
    border-top: none;
    border-left: none;
    border-right: none;
  }

  .detail-tab-btn:hover {
    color: hsl(var(--foreground));
  }

  .detail-tab-active {
    color: hsl(var(--foreground));
    border-bottom-color: hsl(var(--foreground));
    font-weight: 600;
  }

  .detail-tab-count {
    font-size: 0.6875rem;
    padding: 0.125rem 0.5rem;
    border-radius: 9999px;
    background: hsl(var(--muted));
    color: hsl(var(--muted-foreground));
    font-weight: 600;
  }

  .detail-section {
    @apply mb-8;
  }

  .detail-section-header {
    @apply flex items-center gap-3 mb-4 pb-3;
    border-bottom: 1px solid hsl(var(--border) / 0.5);
  }

  .detail-section-title {
    @apply text-lg font-bold flex-1;
  }

  .detail-count {
    @apply inline-flex items-center justify-center min-w-[28px] h-7 px-2 rounded-full text-xs font-bold;
    background: hsl(var(--muted));
    color: hsl(var(--muted-foreground));
  }

  /* Tab context with no heading: just a discreet InfoTip, right-aligned,
     no heavy divider — the sub-tab already names the section. */
  .detail-section-header-bare {
    justify-content: flex-end;
    margin-bottom: 0.75rem;
    padding-bottom: 0;
    border-bottom: none;
  }

  .detail-empty {
    @apply rounded-lg p-6 text-center text-sm text-muted-foreground;
    background: hsl(var(--muted) / 0.3);
    border: 1px dashed hsl(var(--border));
  }

  .profile-readonly-badge {
    @apply ml-auto inline-flex items-center h-6 px-2.5 rounded-full text-xs font-semibold uppercase tracking-wide;
    background: hsl(var(--muted));
    color: hsl(var(--muted-foreground));
    border: 1px solid hsl(var(--border));
  }

  .detail-item {
    @apply flex items-center gap-3 rounded-lg p-3 border;
    background: hsl(var(--card));
    border-color: hsl(var(--border));
  }


  .coverage-score {
    @apply inline-flex items-center gap-1 text-xs font-bold tabular-nums;
    color: hsl(45 80% 35%);
  }
  :global(.dark) .coverage-score {
    color: hsl(45 80% 70%);
  }

  .coverage-score-icon {
    color: hsl(45 90% 50%);
    flex-shrink: 0;
  }

  .detail-related-btn {
    @apply flex items-center justify-between gap-3 w-full rounded-lg p-3 border text-left transition-all duration-200;
    background: hsl(var(--card));
    border-color: hsl(var(--border));
  }
  .detail-related-btn:hover {
    border-color: hsl(var(--foreground) / 0.2);
    background: hsl(var(--muted) / 0.3);
  }

  /* ── Create Benchmark form ──────────────────────────────────────── */
  .create-benchmark-form {
    @apply space-y-5;
  }

  .bench-row-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .bench-row {
    display: grid;
    grid-template-columns: minmax(8rem, 1fr) minmax(8rem, 1.4fr) auto auto;
    gap: 0.5rem;
    align-items: center;
  }
  .bench-row-toggle {
    justify-content: flex-start;
  }
  .bench-row-remove {
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 0.375rem;
    border: 1px solid hsl(var(--border));
    background: hsl(var(--muted) / 0.4);
    color: hsl(var(--muted-foreground));
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
  }
  .bench-row-remove:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .bench-row-add {
    margin-top: 0.5rem;
    font-size: 0.8125rem;
    font-weight: 500;
    color: hsl(var(--foreground));
    background: transparent;
    border: 1px dashed hsl(var(--border));
    border-radius: 0.375rem;
    padding: 0.4rem 0.75rem;
    cursor: pointer;
  }
  .bench-row-add:hover {
    border-color: hsl(var(--foreground) / 0.4);
    background: hsl(var(--muted) / 0.3);
  }
  .form-hint {
    @apply text-xs text-muted-foreground;
    margin-top: -0.25rem;
  }

  .form-toggle-group {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .toggle-wrapper {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .toggle-btn {
    position: relative;
    width: 2.75rem;
    height: 1.5rem;
    border-radius: 9999px;
    border: none;
    cursor: pointer;
    background: hsl(var(--muted));
    transition: background 0.2s;
  }

  .toggle-active {
    background: hsl(var(--primary));
  }

  .toggle-indicator {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 50%;
    background: white;
    transition: transform 0.2s;
  }

  .toggle-indicator-on {
    transform: translateX(1.25rem);
  }

  .toggle-label {
    font-size: 0.8125rem;
    color: hsl(var(--muted-foreground));
    font-weight: 500;
  }

  /* ── Submit form ────────────────────────────────────────────────────── */
  .submit-header {
    @apply text-center mb-8;
  }

  /* Profile page: identicon avatar sits laterally next to the title (centered
     as a group), not stacked above it. */
  .submit-header-titlerow {
    @apply flex items-center justify-center gap-3 mb-2;
  }

  .submit-header-avatar {
    @apply inline-flex items-center justify-center shrink-0;
  }

  .submit-connect-card {
    @apply rounded-xl border p-8 text-center flex flex-col items-center;
    background: hsl(var(--card));
    border-color: hsl(var(--border));
  }

  .submit-form {
    @apply space-y-5;
  }

  .form-group {
    @apply flex flex-col gap-1.5;
  }

  .form-label {
    @apply text-sm font-semibold text-foreground;
    font-family: var(--font-heading);
  }

  .form-input {
    @apply w-full px-4 py-2.5 rounded-lg text-sm transition-all duration-200;
    background: hsl(var(--muted) / 0.3);
    border: 1px solid hsl(var(--border));
    color: hsl(var(--foreground));
  }
  .form-input::placeholder {
    color: hsl(var(--muted-foreground));
  }
  .form-input:focus {
    @apply outline-none;
    background: hsl(var(--background));
    border-color: hsl(var(--foreground) / 0.3);
    box-shadow: 0 0 0 3px hsl(var(--foreground) / 0.06);
  }

  .form-textarea {
    @apply min-h-[120px] resize-y;
  }

  .form-input-error {
    border-color: hsl(var(--destructive)) !important;
  }
  .form-input-error:focus {
    box-shadow: 0 0 0 3px hsl(var(--destructive) / 0.15) !important;
  }

  .field-error-msg {
    @apply text-xs mt-1;
    color: hsl(var(--destructive));
  }

  .submit-btn {
    @apply w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg text-sm font-semibold transition-all duration-200;
    background: hsl(var(--primary));
    color: hsl(var(--primary-foreground));
  }
  .submit-btn:hover:not(:disabled) {
    background: hsl(var(--primary) / 0.85);
  }
  .submit-btn:disabled {
    @apply opacity-50 cursor-not-allowed;
  }

  .link-btn {
    @apply inline underline font-semibold;
    color: hsl(var(--primary));
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
  }
  .link-btn:hover {
    color: hsl(var(--primary) / 0.7);
  }

  .submit-spinner {
    @apply w-4 h-4 rounded-full border-2 border-white/30 border-t-white;
    animation: spin 0.8s linear infinite;
  }

  .submit-success {
    @apply mt-4 p-4 rounded-lg flex items-start gap-3 text-sm;
    background: hsl(142 60% 50% / 0.1);
    border: 1px solid hsl(142 60% 50% / 0.3);
    color: hsl(142 60% 35%);
  }
  :global(.dark) .submit-success {
    color: hsl(142 60% 65%);
  }

  .submit-warning {
    @apply mt-4 p-4 rounded-lg flex items-start gap-3 text-sm;
    background: hsl(40 90% 50% / 0.1);
    border: 1px solid hsl(40 90% 50% / 0.3);
    color: hsl(40 90% 30%);
  }
  :global(.dark) .submit-warning {
    color: hsl(40 90% 70%);
  }

  @keyframes spin { to { transform: rotate(360deg); } }

  :global(.line-clamp-2) {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  /* ── Dialogue (Forum side-rail trigger) Button ─────────────────────── */
  .dialogue-btn {
    @apply inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border bg-transparent cursor-pointer transition-colors;
    color: hsl(var(--muted-foreground));
    border-color: hsl(var(--border));
  }
  .dialogue-btn:hover,
  .dialogue-btn:focus-visible {
    background: hsl(var(--muted));
    color: hsl(var(--foreground));
    outline: none;
  }
  .dialogue-btn-lg {
    @apply px-3 py-2 text-sm;
  }

  /* ── Best Service Highlight ────────────────────────────────────────── */
  .best-service-card {
    @apply mb-6 p-4 rounded-lg border;
    /* Sit on the solid card surface, then layer a clearer primary tint on top so
       the block reads as a distinct, recommended card — the old 0.06/0.02 wash
       was nearly invisible against the page background in light mode. */
    background:
      linear-gradient(
        135deg,
        hsl(var(--primary) / 0.16),
        hsl(var(--primary) / 0.06) 60%
      ),
      hsl(var(--card));
    border-color: hsl(var(--primary) / 0.5);
    box-shadow: 0 1px 3px hsl(var(--primary) / 0.12);
  }
  .best-service-eyebrow {
    @apply flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider mb-2;
    color: hsl(var(--primary));
  }
  .best-service-body {
    @apply flex items-center justify-between gap-4 flex-wrap;
  }
  .best-service-text {
    @apply flex flex-col gap-1 min-w-0;
  }
  .best-service-name {
    @apply text-xl font-bold leading-tight;
    color: hsl(var(--foreground));
  }
  .best-service-id {
    @apply text-xs;
    color: hsl(var(--muted-foreground));
    font-family: var(--font-mono, ui-monospace, monospace);
  }
  .best-service-score {
    @apply flex flex-col items-end shrink-0;
  }
  .best-service-score-value {
    @apply text-2xl font-extrabold leading-none;
    /* Use --foreground (not --primary) so the value stays legible against the
       card background in light mode — the peach primary (HSL 15 80% 73%) was
       too close to the surface tone and disappeared. */
    color: hsl(var(--foreground));
  }
  .best-service-score-label {
    @apply text-[0.65rem] uppercase tracking-wider mt-0.5;
    color: hsl(var(--muted-foreground));
  }
  /* Reputation chip under the composite score — subordinate annotation. */
  .best-service-rep {
    @apply inline-flex items-center gap-1 mt-1.5 px-1.5 py-0.5 rounded;
    background: hsl(var(--muted) / 0.4);
    color: hsl(var(--muted-foreground));
  }
  .best-service-rep-value {
    @apply text-xs font-semibold leading-none;
    font-variant-numeric: tabular-nums;
  }
  .best-service-rep-label {
    @apply text-[0.6rem] uppercase tracking-wider;
  }
  .best-service-actions {
    @apply flex flex-wrap items-center gap-3 mt-3;
  }

  .best-service-download {
    @apply inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium no-underline transition-colors;
    background: hsl(var(--primary));
    color: hsl(var(--primary-foreground));
  }
  .best-service-download:hover {
    opacity: 0.9;
  }

  /* ── Current submissions for this objective (siblings) ─────────────────── */
  .submissions-block {
    margin-bottom: 0.875rem;
  }
  .submissions-head {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    margin-bottom: 0.5rem;
  }
  .submissions-label {
    font-size: 0.8125rem;
    font-weight: 600;
    color: hsl(var(--muted-foreground));
  }
  .submissions-empty {
    display: inline-block;
    font-size: 0.75rem;
    color: hsl(var(--muted-foreground));
    padding: 0.5rem 0.75rem;
    border-radius: 0.375rem;
    background: hsl(var(--muted) / 0.3);
    border: 1px dashed hsl(var(--border));
  }
  /* The sibling list reuses .duplicate-notice-list rows but lives outside the
     old amber <details> box now, so drop its inner divider/padding. */
  .submissions-block .duplicate-notice-list {
    padding: 0;
    border-top: none;
    gap: 0.25rem;
  }

  /* ── Sibling submission rows (shared by the submissions block) ───────── */
  .duplicate-notice-list {
    list-style: none;
    margin: 0;
    padding: 0.25rem 0.25rem 0.375rem;
    border-top: 1px solid hsl(40 90% 50% / 0.2);
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
  }
  .duplicate-notice-row {
    display: flex;
    align-items: center;
    gap: 0.125rem;
  }
  .duplicate-notice-item {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.375rem 0.5rem;
    background: transparent;
    border: 0;
    border-radius: 0.25rem;
    color: hsl(var(--foreground));
    text-align: left;
    cursor: pointer;
    font-size: 0.75rem;
    transition: background-color 0.12s ease;
  }
  .duplicate-notice-discuss {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    background: transparent;
    border: 0;
    border-radius: 0.25rem;
    color: hsl(var(--muted-foreground));
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .duplicate-notice-discuss:hover,
  .duplicate-notice-discuss:focus-visible {
    background: hsl(40 90% 50% / 0.12);
    color: hsl(var(--foreground));
    outline: none;
  }
  .duplicate-notice-item:hover,
  .duplicate-notice-item:focus-visible {
    background: hsl(40 90% 50% / 0.12);
    outline: none;
  }
  .duplicate-notice-item-name {
    font-weight: 500;
  }
  .duplicate-notice-item-domain {
    padding: 0.05rem 0.375rem;
    border-radius: 0.25rem;
    background: hsl(var(--muted));
    color: hsl(var(--muted-foreground));
    font-size: 0.6875rem;
  }
  .duplicate-notice-item-rep {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    margin-left: auto;
    padding: 0.05rem 0.375rem;
    border-radius: 9999px;
    background: hsl(45 90% 50% / 0.15);
    color: hsl(45 80% 35%);
    font-size: 0.6875rem;
    font-weight: 600;
  }
  :global(.dark) .duplicate-notice-item-rep {
    background: hsl(45 90% 50% / 0.12);
    color: hsl(45 80% 70%);
  }
  .duplicate-notice-item-box {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 0.6875rem;
    color: hsl(var(--muted-foreground));
  }

  /* ── Mobile: sibling submissions become cards, not dense single-line rows ───
     At phone widths the avatar + name + domain + rep + hash crammed onto one
     clipped line. Wrap each into a bordered card: name on its own line next to
     the avatar, domain/rep chips below, box hash on the final line. */
  @media (max-width: 640px) {
    .submissions-block .duplicate-notice-list {
      gap: 0.5rem;
    }
    .duplicate-notice-row {
      border: 1px solid hsl(var(--border));
      border-radius: 0.5rem;
      background: hsl(var(--muted) / 0.25);
      align-items: stretch;
      gap: 0;
    }
    .duplicate-notice-item {
      flex-wrap: wrap;
      align-items: center;
      gap: 0.375rem 0.5rem;
      padding: 0.625rem 0.75rem;
      font-size: 0.8125rem;
    }
    .duplicate-notice-item-name {
      flex: 1 1 auto;
      min-width: calc(100% - 1.75rem);
      font-size: 0.8125rem;
    }
    .duplicate-notice-item-rep {
      margin-left: 0;
    }
    .duplicate-notice-item-box {
      flex: 1 1 100%;
      word-break: break-all;
    }
    .duplicate-notice-discuss {
      align-self: center;
      margin-right: 0.375rem;
    }
  }

  /* ── Source Details (collapsible FileCard wrapper) ──────────────────── */
  .source-details {
    border: 1px solid hsl(var(--border));
    border-radius: 0.5rem;
    overflow: hidden;
  }

  .source-summary {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 0.875rem;
    cursor: pointer;
    font-size: 0.8125rem;
    font-weight: 500;
    color: hsl(var(--foreground));
    list-style: none;
    background: hsl(var(--muted) / 0.2);
    transition: background 0.15s;
  }

  .source-summary:hover {
    background: hsl(var(--muted) / 0.4);
  }

  .source-summary::-webkit-details-marker {
    display: none;
  }

  .source-hash-inline-code {
    margin-left: auto;
    font-size: 0.6875rem;
    font-family: monospace;
    color: hsl(var(--muted-foreground));
    padding: 0.125rem 0.375rem;
    border-radius: 0.25rem;
    background: hsl(var(--muted) / 0.5);
  }

  .source-card-container {
    padding: 0.75rem;
  }

  .add-source-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.375rem 0.75rem;
    border-radius: 0.375rem;
    font-size: 0.75rem;
    font-weight: 500;
    color: hsl(var(--muted-foreground));
    background: hsl(var(--muted) / 0.3);
    border: 1px solid hsl(var(--border));
    cursor: pointer;
    transition: all 0.15s;
  }

  .add-source-btn:hover {
    color: hsl(var(--foreground));
    background: hsl(var(--muted) / 0.5);
    border-color: hsl(var(--foreground) / 0.2);
  }

  /* ── File Source Creation Modal ─────────────────────────────────────── */
  .file-source-modal-backdrop {
    position: fixed;
    inset: 0;
    /* Above the sticky navbar; paired with use:portal so it covers the frame. */
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(4px);
  }

  .file-source-modal-content {
    width: 100%;
    max-width: 40rem;
    max-height: 90vh;
    overflow-y: auto;
    border-radius: 0.75rem;
    border: 1px solid hsl(var(--border));
    background: hsl(var(--background));
    padding: 1.5rem;
    margin: 1rem;
    box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
  }

  /* "Register Download Source" carries a denser form than the burn/new-profile
     dialogs, so give just that modal extra width. */
  .file-source-modal-content--wide {
    max-width: 56rem;
  }

  .file-source-modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 1rem;
    padding-bottom: 0.75rem;
    border-bottom: 1px solid hsl(var(--border));
  }

  .file-source-modal-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border-radius: 0.375rem;
    border: none;
    background: none;
    color: hsl(var(--muted-foreground));
    cursor: pointer;
    font-size: 1rem;
    transition: all 0.15s;
  }

  .file-source-modal-close:hover {
    color: hsl(var(--foreground));
    background: hsl(var(--muted) / 0.5);
  }

  /* ── Objective description: roomy, readable, WCAG-AA contrast ──────────── */
  .objective-detail-prose {
    width: 100%;
    max-width: 84ch;
    margin-bottom: 1.5rem;
    font-size: 1rem;
    line-height: 1.75;
    color: hsl(var(--foreground) / 0.85);
    white-space: pre-wrap;
  }

  /* ── Action row: Claim Coverage + Create Benchmark + Open discussion ── */
  .action-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
    margin-bottom: 1.5rem;
  }
  /* Secondary, quiet ghost link — grouped with the CTAs but not competing. */
  .open-discussion-link {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    margin-left: auto;
    padding: 0.625rem 0.75rem;
    font-size: 0.875rem;
    font-weight: 500;
    border-radius: 0.5rem;
    border: 1px solid transparent;
    background: transparent;
    color: hsl(var(--muted-foreground));
    cursor: pointer;
    transition: color 0.15s, background 0.15s;
  }
  .open-discussion-link:hover {
    color: hsl(var(--foreground));
    background: hsl(var(--muted) / 0.5);
  }
  @media (max-width: 560px) {
    .open-discussion-link { margin-left: 0; }
  }

  .create-benchmark-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 1rem;
    font-size: 0.875rem;
    font-weight: 600;
    border-radius: 0.5rem;
    border: 1px solid hsl(var(--border));
    background: hsl(var(--card));
    color: hsl(var(--foreground));
    cursor: pointer;
    transition: all 0.15s;
  }
  .create-benchmark-btn:hover {
    background: hsl(var(--muted) / 0.5);
    border-color: hsl(var(--foreground) / 0.2);
  }
  .create-benchmark-btn-active {
    background: hsl(var(--muted));
    border-color: hsl(var(--foreground) / 0.3);
  }

  /* ── Coverages: per-service per-benchmark card ─────────────────────── */
  .coverage-card {
    border: 1px solid hsl(var(--border));
    border-radius: 0.5rem;
    background: hsl(var(--card));
    padding: 0.875rem 1rem;
  }

  .coverage-action-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .coverage-card-header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }
  .coverage-score {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.75rem;
    font-weight: 700;
    color: hsl(45 80% 35%);
  }
  :global(.dark) .coverage-score {
    color: hsl(45 80% 70%);
  }
  .coverage-score-icon {
    opacity: 0.8;
  }
  .coverage-empty {
    font-size: 0.8125rem;
    color: hsl(var(--muted-foreground));
    margin: 0;
    padding: 0.5rem 0;
  }
  .coverage-benchmark-table {
    width: 100%;
    font-size: 0.8125rem;
    border-collapse: collapse;
  }
  .coverage-benchmark-table th,
  .coverage-benchmark-table td {
    padding: 0.375rem 0.5rem;
    border-bottom: 1px solid hsl(var(--border) / 0.5);
    text-align: left;
  }
  .coverage-benchmark-table th {
    font-weight: 600;
    font-size: 0.6875rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: hsl(var(--muted-foreground));
  }
  .coverage-benchmark-table .num,
  .comparative-table .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .benchmark-block {
    margin-top: 0.75rem;
    border: 1px solid hsl(var(--border) / 0.5);
    border-radius: 0.375rem;
    overflow: hidden;
  }
  .benchmark-block-header {
    display: flex;
    align-items: baseline;
    gap: 0.75rem;
    padding: 0.4rem 0.625rem;
    background: hsl(var(--muted) / 0.2);
    border-bottom: 1px solid hsl(var(--border) / 0.4);
  }
  .benchmark-block-name {
    font-weight: 600;
    font-size: 0.8125rem;
  }
  .benchmark-block-meta {
    margin-left: auto;
    font-size: 0.6875rem;
    color: hsl(var(--muted-foreground));
  }
  .aggregate-row td {
    background: hsl(var(--muted) / 0.15);
    font-weight: 600;
  }
  .td-aggregate-label {
    color: hsl(var(--muted-foreground));
    font-style: italic;
    font-weight: 500 !important;
  }
  .aggregate-label-row td {
    background: hsl(var(--muted) / 0.1) !important;
    padding: 0.25rem 0.625rem !important;
  }
  .aggregate-label-row-td {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    font-size: 0.6875rem;
    color: hsl(var(--muted-foreground));
    font-style: italic;
  }
  .aggregate-label-row-divider {
    font-style: normal;
  }
  .aggregate-row-clickable {
    cursor: pointer;
  }
  .aggregate-row-clickable:hover td {
    background: hsl(var(--muted) / 0.3);
  }
  .all-cases-toggle-icon {
    display: inline-block;
    width: 0.85rem;
    margin-right: 0.25rem;
    color: hsl(var(--muted-foreground));
  }
  .all-cases-detail-row td {
    background: hsl(var(--background));
    font-weight: 400;
    font-size: 0.75rem;
    padding-top: 0.3rem;
    padding-bottom: 0.3rem;
  }
  .all-cases-detail-label {
    color: hsl(var(--muted-foreground));
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .all-cases-detail-index {
    color: hsl(var(--muted-foreground));
    font-variant-numeric: tabular-nums;
    font-size: 0.7rem;
  }
  .all-cases-empty-row td {
    background: hsl(var(--background));
    font-style: italic;
    color: hsl(var(--muted-foreground));
    font-size: 0.75rem;
  }
  .all-cases-empty-cell {
    text-align: center;
  }

  /* ── Comparative (services × benchmarks) matrix ────────────────────── */
  .comparative-wrapper {
    overflow-x: auto;
  }
  .comparative-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8125rem;
  }
  .comparative-table th,
  .comparative-table td {
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid hsl(var(--border) / 0.5);
    text-align: left;
    white-space: nowrap;
  }
  .comparative-table th {
    font-weight: 600;
    font-size: 0.6875rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: hsl(var(--muted-foreground));
    background: hsl(var(--muted) / 0.3);
  }
  .comp-service-col {
    text-align: left;
  }
  .comp-cell-best {
    background: hsl(45 90% 50% / 0.18);
    font-weight: 700;
    color: hsl(45 80% 35%);
  }
  :global(.dark) .comp-cell-best {
    background: hsl(45 90% 50% / 0.18);
    color: hsl(45 80% 75%);
  }
  .comparative-note {
    margin-top: 0.75rem;
    font-size: 0.75rem;
    color: hsl(var(--muted-foreground));
  }
</style>
