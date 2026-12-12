import { describe, expect, it } from "vitest";
import { normalizeProviderObservation } from "../src/provider-integration/observations.js";
import { dispatchAgentRequest } from "../src/agent/index.js";

const pi = {
  source: "openai-pi", schemaVersion: 1, scope: "current-session", accounting: "local-observation-not-billing",
  accounts: [{ provider: "openai-codex-work", usage: { requests: 1, input: 179, cacheRead: 10624, cacheWrite: 0, output: 20, reasoning: null, prompt: 1 }, quota: { source: "live-subscription", observedAt: "2026-12-12T12:00:00Z", values: [{ dimension: "subscription-used", unit: "percent", window: "primary", value: 29 }], authorization: "fixture-secret" } }],
};
describe("read-only observation projection", () => {
  it("computes partitioned Pi usage without leaking source fields or trusting derived totals", async () => {
    const result = await dispatchAgentRequest("/nonexistent-cpm-fixture", { method: "provider.observation.normalize", params: { observation: pi } });
    expect(result).toMatchObject({ ok: true, result: { usageOwner: "pi", accounting: "diagnostic-only", accounts: [{ account: "openai-codex-work", usage: { promptTokens: 10803, cacheReadTokens: 10624, cachedPromptFraction: 10624/10803, reasoningTokens: null } }] } });
    expect(JSON.stringify(result)).not.toContain("fixture-secret");
  });
  it("does not add inclusive OCX cache tokens twice or count attempts", () => {
    const result = normalizeProviderObservation({ source: "opencodex", entry: { timestamp: 1797076800000, usageStatus: "reported", usage: { inputTokens: 10803, cacheReadInputTokens: 10624, outputTokens: 20 }, attempts: [{ usage: { inputTokens: 99999 } }] } });
    expect(result).toMatchObject({ usageOwner: "opencodex", scope: "gateway-request", accounting: "diagnostic-only", usage: { promptTokens: 10803, cacheReadTokens: 10624, cachedPromptFraction: 10624/10803 } });
  });
  it("validates cache writes even when reads are unknown", () => {
    const observe = (usage: Record<string, number>) => normalizeProviderObservation({ source: "opencodex", entry: { timestamp: 0, usageStatus: "reported", usage } });
    expect(() => observe({ inputTokens: 1, cacheCreationInputTokens: 2 })).toThrow(/exceed/);
    expect(() => observe({ inputTokens: 3, cacheReadInputTokens: 2, cacheCreationInputTokens: 2 })).toThrow(/exceed/);
    expect(observe({ inputTokens: 1, cacheCreationInputTokens: 1 })).toMatchObject({ usage: { cacheReadTokens: null, cacheWriteTokens: 1, cachedPromptFraction: null } });
  });
  it("rejects non-string OCX statuses instead of coercing them", () => {
    expect(() => normalizeProviderObservation({ source: "opencodex", entry: { timestamp: 0, usageStatus: ["reported"] } })).toThrow(/status/);
  });
  it("keeps unavailable usage unknown and rejects invalid counters and sources", () => {
    expect(normalizeProviderObservation({ source: "opencodex", entry: { timestamp: 1797076800000, usageStatus: "estimated", usage: { inputTokens: 100 } } })).toMatchObject({ usage: null, quota: null });
    expect(() => normalizeProviderObservation({ source: "opencodex", entry: { timestamp: 1797076800000, usageStatus: "reported", usage: { inputTokens: 1, cacheReadInputTokens: 2 } } })).toThrow(/exceed/);
    expect(() => normalizeProviderObservation({ ...pi, accounts: [pi.accounts[0], pi.accounts[0]] })).toThrow(/Duplicate/);
    expect(() => normalizeProviderObservation({ source: "devin" })).toThrow(/Unsupported/);
  });
});
