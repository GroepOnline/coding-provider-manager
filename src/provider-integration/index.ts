/** Read-only binding contract; runtime enforcement and usage accounting remain with the executor. */
import { getProvider, modelProtocol } from "../providers/catalog.js";

const surfaces = [
  "pi",
  "opencode",
  "opencodex",
  "devin",
  "gemini-cli",
] as const;
type Surface = (typeof surfaces)[number];
const safeModel = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/;
const slotName = /^[a-z][a-z0-9]{0,19}$/;
const piSlot = /^openai(?:-codex)?(?:-([a-z][a-z0-9]{0,19}))?$/;

export function piModelIdsFromList(
  output: string,
  provider: string
): Set<string> {
  const ids = new Set<string>();
  let table = false;
  for (const line of output.split(/\r?\n/)) {
    const columns = line.trim().split(/\s+/).filter(Boolean);
    if (columns[0] === "provider" && columns[1] === "model") {
      table = true;
      continue;
    }
    if (table && columns[0] === provider && columns[1]) ids.add(columns[1]);
  }
  return ids;
}

export function piAccountNames(value = "personal,work"): string[] {
  const names = value
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (
    names.length > 12 ||
    names.some((name) => !slotName.test(name) || name === "codex")
  ) {
    throw new Error(
      "Invalid OPENAI_PI_ACCOUNTS: expected at most 12 short lowercase names, excluding codex"
    );
  }
  return [...new Set(names)];
}

/** Named slots belong to Pi, not to the unrelated CPM key aliases or Codex account managers. */
export function piAccountLaunch(
  account: string,
  model: string,
  args: string[] = [],
  configuredNames?: string
) {
  const slot = piSlot.exec(account);
  if (
    !slot ||
    (slot[1] && !piAccountNames(configuredNames).includes(slot[1]))
  ) {
    throw new Error(
      "Select an existing Pi provider slot (openai, openai-codex or an explicitly configured named slot)"
    );
  }
  if (!safeModel.test(model) || model.includes("/"))
    throw new Error("An explicit bare Pi model ID is required");
  // These options can override the initial selection or disable the extension.
  if (
    args.some((arg) =>
      /^(?:--(?:provider|model|models|no-extensions|extension|resume|continue|session|session-dir|fork|no-session)(?:=|$)|-(?:ne|e|r|c)(?:$|=|[^-]))/.test(
        arg
      )
    )
  ) {
    throw new Error(
      "Pi account launch does not accept conflicting model, extension or session flags"
    );
  }
  if (args.some((arg) => arg === "--"))
    throw new Error("Pi account launch does not accept an argument separator");
  return {
    command: "pi",
    args: ["--provider", account, "--model", model, ...args],
    accountOwner: "pi" as const,
    credentialKind:
      account === "openai-codex" || account.startsWith("openai-codex-")
        ? "client-oauth"
        : "client-api-key",
    priorityRequested: model.endsWith("-fast"),
    initialSelectionOnly: true,
  };
}

export function providerArchitecture() {
  return {
    schemaVersion: 1,
    policyOwner: "cpm",
    fleetSecretOwner: "chefvault",
    gatewayRuntimeOwner: "opencodex",
    telemetry: {
      centralExporter: "existing-collector",
      createsStore: false,
      gatewayUsageOwner: "opencodex",
      directUsageOwner: "executing-client",
    },
    surfaces: [
      {
        id: "pi",
        modes: ["native", "gateway-guided"],
        accountOwner: "pi",
        cacheOwner: "pi-provider-extension",
        quotaOwner: "pi-provider",
        package: "@groeponline/openai-pi",
      },
      {
        id: "opencode",
        modes: ["native", "gateway-guided"],
        accountOwner: "opencode",
        cacheOwner: "provider",
        quotaOwner: "account-driver",
      },
      {
        id: "opencodex",
        modes: ["gateway"],
        accountOwner: "chefvault-or-runtime",
        cacheOwner: "opencodex",
        quotaOwner: "opencodex",
        package: "@groeponline/opencodex",
      },
      {
        id: "devin",
        modes: ["vendor-managed"],
        accountOwner: "devin",
        cacheOwner: "vendor",
        quotaOwner: "vendor",
      },
      {
        id: "gemini-cli",
        modes: ["vendor-managed"],
        accountOwner: "google",
        cacheOwner: "google",
        quotaOwner: "google",
      },
    ],
  };
}

function required(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  if (typeof value !== "string" || !value) throw new Error("Missing " + key);
  return value;
}

/** Never resolve secrets, infer entitlements, read private client state or silently substitute a model. */
export function previewProviderBinding(
  params: Record<string, unknown>,
  fleetMode: boolean,
  configuredNames?: string
) {
  const surface = required(params, "surface") as Surface;
  const mode = required(params, "mode");
  if (!surfaces.includes(surface)) throw new Error("Unsupported surface");
  const capability = providerArchitecture().surfaces.find(
    (item) => item.id === surface
  )!;
  if (!capability.modes.includes(mode))
    throw new Error("Unsupported surface/mode");
  const model = required(params, "model");
  if (!safeModel.test(model)) throw new Error("Invalid model ID");
  if (
    params.account !== undefined &&
    !(surface === "pi" && mode === "native")
  ) {
    throw new Error(
      "Account selection belongs to the executing runtime or delegated account driver"
    );
  }
  const provider = required(params, "provider");
  if (mode === "vendor-managed") {
    if (provider !== (surface === "devin" ? "devin" : "google"))
      throw new Error(
        "Vendor-managed surface does not support arbitrary provider injection"
      );
    return {
      schemaVersion: 1,
      surface,
      mode,
      provider,
      model,
      status: "vendor-managed",
      quota: "unknown",
      cache: "vendor-managed",
      usageOwner: provider,
      fallback: "not-controlled",
      writes: false,
    };
  }
  if (fleetMode && mode === "native")
    throw new Error(
      "Fleet mode requires the managed gateway for third-party provider access"
    );
  const profile = getProvider(provider);
  const baseModel =
    surface === "pi" && mode === "native" && model.endsWith("-fast")
      ? model.slice(0, -5)
      : model;
  const known = profile.models.find((item) => item.id === baseModel);
  if (!known)
    throw new Error(
      "Model absent from CPM static catalog; validate with the owning runtime before extending the binding"
    );
  const protocol = modelProtocol(profile, known);
  if (params.protocol !== undefined && params.protocol !== protocol)
    throw new Error("Model/protocol mismatch");
  if (
    mode === "native" &&
    profile.allowedTools &&
    !profile.allowedTools.includes(surface as "pi" | "opencode")
  )
    throw new Error("Provider policy does not allow this surface");
  if (surface === "pi" && mode === "native") {
    if (provider !== "openai")
      throw new Error(
        "This native binding is for OpenAI Pi; existing pi-zai adapter is unchanged"
      );
    if (model.endsWith("-fast") && protocol !== "openai-responses")
      throw new Error("Priority requires a Responses model");
    const launch = piAccountLaunch(
      required(params, "account"),
      model,
      [],
      configuredNames
    );
    return {
      schemaVersion: 1,
      surface,
      mode,
      provider,
      model,
      protocol,
      status: "local-launch",
      launch,
      quota: "unknown",
      cache: "pi-owned",
      usageOwner: "pi",
      fallback: "not-authorized-by-cpm",
      writes: false,
    };
  }
  return {
    schemaVersion: 1,
    surface,
    mode,
    provider,
    model,
    protocol,
    status: mode.startsWith("gateway")
      ? "requires-runtime-validation"
      : "delegated",
    quota: "unknown",
    cache: mode.startsWith("gateway") ? "opencodex-owned" : "provider-owned",
    usageOwner: mode.startsWith("gateway") ? "opencodex" : surface,
    fallback: "not-authorized-by-cpm",
    writes: false,
  };
}
