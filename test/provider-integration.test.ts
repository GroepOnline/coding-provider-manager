import { describe, expect, it } from "vitest";
import {
  piAccountLaunch,
  piAccountNames,
  piModelIdsFromList,
  previewProviderBinding,
  providerArchitecture,
} from "../src/provider-integration/index.js";
import { agentManifest, dispatchAgentRequest } from "../src/agent/index.js";
import { piAdapter } from "../src/adapters/pi.js";
import { getProvider } from "../src/providers/catalog.js";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const input = {
  surface: "pi",
  mode: "native",
  provider: "openai",
  account: "openai-codex-work",
  model: "gpt-5.6-luna",
};
describe("unified provider binding", () => {
  it("preserves five surfaces and exactly one usage owner per route without creating a ledger", () => {
    const contract = providerArchitecture();
    expect(contract.surfaces.map((x) => x.id)).toEqual([
      "pi",
      "opencode",
      "opencodex",
      "devin",
      "gemini-cli",
    ]);
    expect(contract.telemetry).toMatchObject({
      createsStore: false,
      gatewayUsageOwner: "opencodex",
    });
    expect(previewProviderBinding(input, false)).toMatchObject({
      usageOwner: "pi",
      quota: "unknown",
      writes: false,
    });
    expect(
      previewProviderBinding(
        {
          surface: "opencode",
          mode: "gateway-guided",
          provider: "openai",
          model: "gpt-5.6-luna",
        },
        true
      )
    ).toMatchObject({
      usageOwner: "opencodex",
      status: "requires-runtime-validation",
    });
  });
  it("uses explicit Pi slots, preserves model identity and requests priority only explicitly", () => {
    expect(piAccountLaunch("openai-codex-work", "gpt-5.6-luna")).toMatchObject({
      args: ["--provider", "openai-codex-work", "--model", "gpt-5.6-luna"],
      credentialKind: "client-oauth",
      priorityRequested: false,
      initialSelectionOnly: true,
    });
    expect(
      piAccountLaunch("openai-work", "gpt-5.6-luna-fast").priorityRequested
    ).toBe(true);
    expect(piAccountNames("work,work,personal")).toEqual(["work", "personal"]);
    expect(
      piAccountLaunch("openai-codex-studio", "gpt-5.6-luna", [], "studio")
        .accountOwner
    ).toBe("pi");
  });
  it("parses only exact rows from Pi's model table", () => {
    const output = [
      "noise before the table",
      "provider          model              context  max-out  thinking  images",
      "openai-codex-work  gpt-5.6-luna       1M       128K     yes       no",
      "openai-work        gpt-5.6-luna-fast  1M       128K     yes       no",
      "other-codex-work   gpt-5.6-luna       1M       128K     yes       no",
    ].join("\n");
    expect([...piModelIdsFromList(output, "openai-codex-work")]).toEqual([
      "gpt-5.6-luna",
    ]);
    expect(piModelIdsFromList(output, "missing").size).toBe(0);
  });
  it("fails closed on unknown slots, override flags, bad models, and fleet native access", () => {
    expect(() =>
      piAccountLaunch("openai-codex-other", "gpt-5.6-luna")
    ).toThrow();
    expect(() => piAccountNames("codex")).toThrow();
    for (const arg of [
      "--provider=other",
      "--model",
      "--models",
      "-ne",
      "--resume",
      "--",
      "-e/path",
    ]) {
      expect(() =>
        piAccountLaunch("openai-work", "gpt-5.6-luna", [arg])
      ).toThrow();
    }
    expect(() => piAccountLaunch("openai-work", "other/model")).toThrow();
    expect(() => previewProviderBinding(input, true)).toThrow(/Fleet mode/);
    expect(() =>
      previewProviderBinding({ ...input, model: "nonexistent" }, false)
    ).toThrow(/absent/);
    expect(() =>
      previewProviderBinding(
        { ...input, protocol: "anthropic-messages" },
        false
      )
    ).toThrow(/mismatch/);
  });
  it("does not invent Devin/Gemini provider support or quota", () => {
    expect(
      previewProviderBinding(
        {
          surface: "devin",
          mode: "vendor-managed",
          provider: "devin",
          model: "vendor-default",
        },
        true
      )
    ).toMatchObject({ quota: "unknown", status: "vendor-managed" });
    expect(
      previewProviderBinding(
        {
          surface: "gemini-cli",
          mode: "vendor-managed",
          provider: "google",
          model: "gemini",
        },
        true
      )
    ).toMatchObject({ quota: "unknown", usageOwner: "google" });
    expect(() =>
      previewProviderBinding(
        {
          surface: "gemini-cli",
          mode: "vendor-managed",
          provider: "openai",
          model: "gpt",
        },
        false
      )
    ).toThrow();
    expect(() =>
      previewProviderBinding(
        { surface: "devin", mode: "gateway", provider: "openai", model: "gpt" },
        false
      )
    ).toThrow();
  });
  it("registers nonmutating agent methods and a manual OpenAI Pi adapter", async () => {
    const home = await mkdtemp(join(tmpdir(), "cpm-provider-binding-"));
    try {
      expect(agentManifest().methods).toContain("provider.binding.preview");
      expect(
        await dispatchAgentRequest(home, { method: "provider.architecture" })
      ).toMatchObject({ ok: true, result: { policyOwner: "cpm" } });
      expect(
        await dispatchAgentRequest(home, {
          method: "provider.binding.preview",
          params: input,
        })
      ).toMatchObject({ ok: true, result: { status: "local-launch" } });
      const provider = getProvider("openai");
      expect(
        await piAdapter.plan({
          home,
          cwd: home,
          provider,
          models: provider.models,
          selectedModel: input.model,
        })
      ).toMatchObject({ status: "manual", tool: "pi" });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });
});
