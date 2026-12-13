# Unified provider architecture (review candidate)

Extends PSP-007; no repository, package, secret authority or telemetry store is introduced.
CPM is desired policy and account metadata; ChefVault owns fleet credentials and leases;
OpenCodex owns runtime gateway selection, budget/concurrency enforcement where supported,
attempt logging and provider request observations. Standalone Pi owns native OAuth/key
slots and local session counters. OpenCode may use its own delegated account manager or the
gateway. Devin and Gemini CLI retain vendor authentication and accounting; arbitrary
provider injection is unsupported until a documented contract is verified.

## Binding and request lifecycle

1. CPM previews explicit surface, mode, provider, model, protocol and account binding.
2. Fleet native provider access is not authorized by this preview; route via the existing
   authenticated OCX gateway. Standalone Pi selects the initial exact provider/model.
3. No implied model substitution, priority, entitlement, or quota. A preview is not a lease
   and does not prove runtime availability. A stale/unknown quota is not zero or unlimited.
4. Actual execution owner makes the request. Gateway traffic has one accounting owner (OCX);
   direct traffic has one owner (executing client/vendor). Local UI counters are not an
   additional central source. Existing collector receives only authoritative records.
5. Native client OAuth remains client-owned; never copy refresh tokens or correlate accounts
   by email alone. Fleet identity uses approved opaque ChefVault references.

## Integration limits

CPM's existing PSP policy output is a desired document, not evidence that OCX consumes it.
OCX already has credentialRef/lease handling and per-attempt usage logs. A future policy
consumer must validate revision and limits atomically and fail closed on missing policy or
unsupported enforcement; do not activate any generated policy until that integration passes.
No direct gateway wiring is added for Pi/Devin/Gemini by this change. OpenCode gateway binding
is a guided preview, not a client config write. Existing pi-zai behavior stays unchanged.

Quota: preserve unit/window/source/timestamp; only compare equivalent dimensions. Cache:
provider-specific semantics, stable prefix and account affinity, no cross-account cache
promise. Distinguish cached reads/writes, uncached prompt, output, reasoning (subset where
applicable); absence is unknown. Never sum logical requests with their retry attempts.
A single correlation ID ties client/session to gateway request and attempt ID, without
emitting duplicate central billing events. Historical eval ingestion is not billing.

The package manifest is authoritative; README scope drift was corrected without renaming.

## Read-only observation contract

`provider.observation.normalize` accepts an existing Pi v1 current-session JSON snapshot
or an OpenCodex canonical usage entry as `{source: "opencodex", entry: ...}`. It projects
only numeric usage and typed Pi quota dimensions; it never reads files, polls endpoints,
copies account credentials, persists output or produces billing events. It recomputes Pi
prompt totals from complete partitions and uses inclusive OCX inputTokens directly.
Unknown counters stay null; estimated/unreported OCX usage is not reported as measured.
It does not join identities, add requests to attempts or merge overlapping observations.
Use the existing telemetry owner to perform those operations with stable identifiers.
