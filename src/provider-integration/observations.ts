/** Pure read-only projection of an existing local or gateway observation.
 * No polling, persistence, forwarding or account alias merging.
 */
type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Expected observation object");
  return value as RecordValue;
}
function count(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid token count");
  return value;
}
function iso(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error("Invalid observation timestamp");
  return new Date(value).toISOString();
}
function quota(value: unknown) {
  if (value === null || value === undefined) return null;
  const q = record(value);
  if (q.source !== "response-headers" && q.source !== "live-subscription") throw new Error("Unknown quota source");
  if (!Array.isArray(q.values) || q.values.length < 1 || q.values.length > 4) throw new Error("Invalid quota dimensions");
  const values = q.values.map(value => {
    const item = record(value);
    const n = item.value;
    if (item.dimension === "subscription-used" && item.unit === "percent" && (item.window === "primary" || item.window === "secondary") && typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100) {
      return { dimension: item.dimension, unit: item.unit, window: item.window, value: n };
    }
    if (q.source === "response-headers" && item.dimension === "rate-limit-remaining" && (item.unit === "requests" || item.unit === "tokens") && n != null) {
      return { dimension: item.dimension, unit: item.unit, value: count(n) };
    }
    throw new Error("Invalid quota dimension or unit");
  });
  const dimensions = values.map(v => v.dimension + ":" + v.unit + ":" + (v.window ?? ""));
  if (new Set(dimensions).size !== values.length) throw new Error("Duplicate quota dimension");
  return { source: q.source, observedAt: iso(q.observedAt), values };
}
function usage(prompt: number | null, read: number | null, write: number | null, output: number | null, reasoning: number | null) {
  if (prompt !== null && ((read !== null && read > prompt) || (write !== null && write > prompt - (read ?? 0)))) {
    throw new Error("Cache token counts exceed prompt");
  }
  return {
    promptTokens: prompt, cacheReadTokens: read, cacheWriteTokens: write,
    outputTokens: output, reasoningTokens: reasoning,
    cachedPromptFraction: prompt !== null && prompt > 0 && read !== null ? read / prompt : null,
  };
}
export function normalizeProviderObservation(value: unknown) {
  const input = record(value);
  if (input.source === "openai-pi") {
    if (input.schemaVersion !== 1 || input.scope !== "current-session" || input.accounting !== "local-observation-not-billing" || !Array.isArray(input.accounts) || input.accounts.length > 26) throw new Error("Unsupported Pi snapshot");
    const accounts = input.accounts.map(value => {
      const row = record(value);
      if (typeof row.provider !== "string" || !/^openai(?:-codex)?(?:-[a-z][a-z0-9]{0,19})?$/.test(row.provider)) throw new Error("Invalid Pi slot ID");
      if (row.usage === null) return { account: row.provider, requests: null, usage: null, quota: quota(row.quota) };
      const u = record(row.usage);
      const n = count(u.requests);
      if (n === null || n < 1) throw new Error("Invalid observation count");
      const uncached = count(u.input), read = count(u.cacheRead), write = count(u.cacheWrite);
      const prompt = uncached !== null && read !== null && write !== null ? count(uncached + read + write) : null;
      return { account: row.provider, requests: n, usage: usage(prompt, read, write, count(u.output), count(u.reasoning)), quota: quota(row.quota) };
    });
    if (new Set(accounts.map(a => a.account)).size !== accounts.length) throw new Error("Duplicate Pi account");
    return { schemaVersion: 1, source: input.source, scope: "current-session", accounting: "diagnostic-only", usageOwner: "pi", accounts };
  }
  if (input.source === "opencodex") {
    const entry = record(input.entry);
    // Canonical OCX inputTokens already includes cache read and creation. Never add those again.
    if (typeof entry.usageStatus !== "string" || !["reported", "unreported", "unsupported", "estimated"].includes(entry.usageStatus)) throw new Error("Unknown OCX usage status");
    if (typeof entry.timestamp !== "number" || !Number.isFinite(entry.timestamp) || Math.abs(entry.timestamp) > 8640000000000000) throw new Error("Invalid observation timestamp");
    const u = entry.usageStatus === "reported" && entry.usage != null ? record(entry.usage) : null;
    const tokens = u ? usage(count(u.inputTokens), count(u.cacheReadInputTokens ?? u.cachedInputTokens), count(u.cacheCreationInputTokens), count(u.outputTokens), count(u.reasoningOutputTokens)) : null;
    return { schemaVersion: 1, source: input.source, scope: "gateway-request", accounting: "diagnostic-only", usageOwner: "opencodex", observedAt: new Date(entry.timestamp).toISOString(), usageStatus: entry.usageStatus, usage: tokens, quota: null };
  }
  throw new Error("Unsupported observation source; do not infer vendor-managed usage");
}
