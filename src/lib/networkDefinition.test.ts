import { describe, it, expect } from 'vitest';
import {
  makeNetworkDefinition,
  networkFormalOf,
  networkSpecFromFormal,
  networkSpecOf,
  networkDefinitionId,
  isNetworkDefinition,
  assessNetwork,
  type NetworkFormalSpec
} from './networkDefinition';
import { buildNetworkDefinitionOpinion } from './registry/core.mjs';
import { TrustLevel, AccessLevel, computeFrameworkScores } from './trustFramework';

const SPEC: NetworkFormalSpec = {
  protocol: 'grpc/celaut-v1',
  peerDiscovery: 'environment_variable',
  actions: {
    'peer-discovery': 'Locate other peers on the domain.',
    'message-delivery': 'Deliver a message to a peer.',
    'service-launch': 'Request a peer to launch a service.'
  }
};

describe('makeNetworkDefinition', () => {
  it('builds a well-formed network definition', () => {
    const def = makeNetworkDefinition('celaut comm domain', 'The celaut peer comm domain.', SPEC);
    expect(def.name).toBe('celaut comm domain');
    expect(isNetworkDefinition(def)).toBe(true);
    expect(networkSpecOf(def)).toEqual(SPEC);
  });

  it('rejects a blank name, blank prose, and empty action sets', () => {
    expect(() => makeNetworkDefinition('  ', 'x', SPEC)).toThrow(/name/);
    expect(() => makeNetworkDefinition('ok', '   ', SPEC)).toThrow(/prose/);
    expect(() => makeNetworkDefinition('ok', 'x', { ...SPEC, actions: {} })).toThrow(/action/);
    expect(() => makeNetworkDefinition('ok', 'x', { ...SPEC, protocol: '' })).toThrow(/protocol/);
  });
});

describe('the formal of a network', () => {
  it('round-trips through the formal object, with the actions in canonical order', () => {
    const formal = networkFormalOf(SPEC);
    expect(Object.keys(formal)).toEqual(['actions', 'peer_discovery', 'protocol']);
    expect(Object.keys(formal.actions)).toEqual(Object.keys(SPEC.actions).sort());
    expect(networkSpecFromFormal(formal)).toEqual(SPEC);
    expect(networkSpecFromFormal({ actions: {}, peer_discovery: 'x', protocol: 'y' })).toBeNull();
    expect(networkSpecFromFormal('{}')).toBeNull();
  });

  it('the id of a network is the id of the canonical bytes of its formal, and the builder agrees', () => {
    const def = makeNetworkDefinition('n', 'x', SPEC);
    const id = networkDefinitionId(def);
    expect(id).toMatch(/^[0-9a-f]{64}:[0-9a-f]{64}$/);
    const plan = buildNetworkDefinitionOpinion({ name: def.name, prose: def.prose, formal: networkFormalOf(def.formal) });
    expect(plan.id).toBe(id);
    // Two orders of the same actions are one network.
    const reordered = makeNetworkDefinition('other', 'y', { ...SPEC, actions: Object.fromEntries(Object.entries(SPEC.actions).reverse()) });
    expect(networkDefinitionId(reordered)).toBe(id);
  });
});

describe('assessNetwork → trust framework', () => {
  it('pairs every declared action with its trust/access levels and scores off-chain', () => {
    const def = makeNetworkDefinition('celaut-comm-domain', 'The celaut peer comm domain.', SPEC);
    const content = assessNetwork(def, {
      'peer-discovery': { trust: TrustLevel.CryptoEconomic, access: AccessLevel.VerifiableArtifact },
      'message-delivery': { trust: TrustLevel.TrustMinimized, access: AccessLevel.VerifiableArtifact },
      'service-launch': { trust: TrustLevel.Fiduciary, access: AccessLevel.CentralizedService }
    });
    // The formal is canonical JSON: the action names are sorted by their bytes.
    expect(content.actions.map((a) => a.name)).toEqual(Object.keys(SPEC.actions).sort());

    const scores = computeFrameworkScores(content.actions);
    // worst level present is Fiduciary (3); mean of [2,1,1,1,3,2] = 10/6 = 1.67
    expect(scores.weakestLink).toBe(3);
    expect(scores.averageRisk).toBe(1.67);
  });

  it('rejects level maps that miss or overshoot the declared actions', () => {
    const def = makeNetworkDefinition('n', 'x', { ...SPEC, actions: { a: 'A.', b: 'B.' } });
    expect(() =>
      assessNetwork(def, { a: { trust: TrustLevel.TrustMinimized, access: AccessLevel.VerifiableArtifact } })
    ).toThrow(/missing: \[b\]/);
    expect(() =>
      assessNetwork(def, {
        a: { trust: TrustLevel.TrustMinimized, access: AccessLevel.VerifiableArtifact },
        b: { trust: TrustLevel.TrustMinimized, access: AccessLevel.VerifiableArtifact },
        c: { trust: TrustLevel.TrustMinimized, access: AccessLevel.VerifiableArtifact }
      })
    ).toThrow(/extra: \[c\]/);
  });
});
