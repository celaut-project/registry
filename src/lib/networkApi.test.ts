/**
 * Tests for the full network-definition + trust-framework creation flow
 * exercised by NetworkPage.svelte and ServicePage.svelte.
 *
 * Pure-function coverage only — network calls (loadNetworkDefinitions, etc.)
 * require a live Ergo Explorer and are integration-tested separately.
 */
import { describe, it, expect } from 'vitest';
import {
  makeNetworkDefinition,
  networkFormalOf,
  networkSpecFromFormal,
  isNetworkDefinition,
  assessNetwork,
  networkSpecOf,
  type NetworkFormalSpec
} from './networkDefinition';
import { buildNetworkDefinitionOpinion, parseNetworkDefinitionContent } from './registry/core.mjs';
import {
  TrustLevel,
  AccessLevel,
  encodeFrameworkR9,
  decodeFrameworkR9,
  computeFrameworkScores
} from './trustFramework';
import { get } from 'svelte/store';
import {
  viewedNetworkId,
  viewedServiceId,
  networkPageReturn,
  serviceDataFormState
} from './stores';

// ── Shared fixtures ──────────────────────────────────────────────────────────
const SPEC: NetworkFormalSpec = {
  protocol: 'grpc/celaut-v1',
  peerDiscovery: 'environment_variable',
  actions: {
    'peer-discovery': 'Locate other peers on the domain.',
    'message-delivery': 'Deliver a message to a peer.',
    'service-launch': 'Request a peer to launch a service.'
  }
};
// The formal is canonical JSON: the action names are sorted by their bytes.
const ACTION_NAMES = Object.keys(SPEC.actions).sort();

// ── Full creation flow: make → encode → decode → isNetwork ───────────────────
describe('network definition creation flow (NetworkPage path)', () => {
  it('produces a well-formed network definition that survives the content round-trip', () => {
    const def = makeNetworkDefinition('my net', 'My network.', SPEC);
    const plan = buildNetworkDefinitionOpinion({ name: def.name, prose: def.prose, formal: networkFormalOf(def.formal) });
    const decoded = parseNetworkDefinitionContent(plan.content)!;

    expect(decoded.name).toBe('my net');
    expect(isNetworkDefinition({ name: decoded.name, prose: decoded.prose, formal: networkSpecFromFormal(decoded.formal)! })).toBe(true);
    expect(networkSpecFromFormal(decoded.formal)).toEqual(SPEC);
  });

  it('isNetworkDefinition returns false for a formal that is not the network form', () => {
    const def = makeNetworkDefinition('my-net', 'My network.', SPEC);
    expect(isNetworkDefinition({ ...def, formal: { ...def.formal, actions: {} } })).toBe(false);
  });

  it('isNetworkDefinition guards access to .formal.actions', () => {
    const def = makeNetworkDefinition('my-net', 'My network.', SPEC);
    if (isNetworkDefinition(def)) {
      expect(networkSpecOf(def)?.actions).toEqual(SPEC.actions);
      expect(Object.keys(networkSpecOf(def)!.actions)).toEqual(ACTION_NAMES);
    } else {
      throw new Error('Expected isNetworkDefinition to be true');
    }
  });
});

// ── Trust framework: assessNetwork → encode → decode → scores ────────────────
describe('trust framework creation flow (NetworkPage trust-framework form)', () => {
  it('encodes and decodes a full framework for all declared actions', () => {
    const def = makeNetworkDefinition('my-net', 'My network.', SPEC);
    const levels = {
      'peer-discovery': { trust: TrustLevel.CryptoEconomic, access: AccessLevel.VerifiableArtifact },
      'message-delivery': { trust: TrustLevel.TrustMinimized, access: AccessLevel.VerifiableArtifact },
      'service-launch': { trust: TrustLevel.Fiduciary, access: AccessLevel.CentralizedService }
    };
    const fw = assessNetwork(def, levels);
    const encoded = encodeFrameworkR9(fw.actions);
    const decoded = decodeFrameworkR9(encoded);

    expect(decoded.actions.map((a) => a.name)).toEqual(ACTION_NAMES);
    const byName = Object.fromEntries(decoded.actions.map((a) => [a.name, a]));
    expect(byName['peer-discovery'].trust).toBe(TrustLevel.CryptoEconomic);
    expect(byName['service-launch'].access).toBe(AccessLevel.CentralizedService);
  });

  it('computeFrameworkScores reflects the selected trust/access levels', () => {
    const allTrustMinimized = ACTION_NAMES.map((name) => ({
      name,
      trust: TrustLevel.TrustMinimized,
      access: AccessLevel.VerifiableArtifact
    }));
    const scores = computeFrameworkScores(allTrustMinimized);
    expect(scores.weakestLink).toBe(1);
    expect(scores.averageRisk).toBe(1);
  });

  it('weakest-link reflects the worst action in a mixed set', () => {
    const mixed = [
      { name: 'peer-discovery', trust: TrustLevel.TrustMinimized, access: AccessLevel.VerifiableArtifact },
      { name: 'service-launch', trust: TrustLevel.Fiduciary, access: AccessLevel.CentralizedService }
    ];
    const scores = computeFrameworkScores(mixed);
    expect(scores.weakestLink).toBe(3);
    expect(scores.averageRisk).toBeGreaterThan(1);
  });
});

// ── Stores: initial state and mutation ───────────────────────────────────────
describe('page navigation stores', () => {
  it('viewedNetworkId initialises null and can be set', () => {
    expect(get(viewedNetworkId)).toBeNull();
    viewedNetworkId.set('abc123');
    expect(get(viewedNetworkId)).toBe('abc123');
    viewedNetworkId.set(null);
  });

  it('viewedServiceId initialises null', () => {
    expect(get(viewedServiceId)).toBeNull();
  });

  it('networkPageReturn carries return-to-serviceForm type', () => {
    expect(get(networkPageReturn)).toBeNull();
    networkPageReturn.set({ type: 'serviceForm' });
    const ret = get(networkPageReturn);
    expect(ret?.type).toBe('serviceForm');
    networkPageReturn.set(null);
  });

  it('networkPageReturn carries return-to-service type with serviceId', () => {
    networkPageReturn.set({ type: 'service', serviceId: 'deadbeef' });
    const ret = get(networkPageReturn);
    expect(ret?.type).toBe('service');
    if (ret?.type === 'service') {
      expect(ret.serviceId).toBe('deadbeef');
    }
    networkPageReturn.set(null);
  });

  it('serviceDataFormState is null by default and accepts form state', () => {
    expect(get(serviceDataFormState)).toBeNull();
    serviceDataFormState.set({
      serviceId: 'abc',
      prose: 'My service',
      containerArchitecture: 'linux/amd64',
      apiSlots: [{ port: '8080', transport: ['tcp'], protocol: ['grpc'] }],
      networkItems: [{ type: 'inline', tags: ['network:my-net'] }],
      metadataJson: '{}',
      kind: 'data'
    });
    const state = get(serviceDataFormState);
    expect(state?.prose).toBe('My service');
    expect(state?.apiSlots[0].port).toBe('8080');
    expect(state?.networkItems[0]).toMatchObject({ type: 'inline' });
    serviceDataFormState.set(null);
  });
});
