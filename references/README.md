# Local reference shelf

This folder holds third-party material used **only as reference**. None of it is
part of Unqueue's source, none of it is linked into the contracts or the app, and
the clones and downloaded docs are gitignored (`references/repos/` and
`references/docs/`).

- `repos/` — shallow clones pinned on 2026-12-15 (commits are recorded in
  [`../docs/SOURCES.md`](../docs/SOURCES.md)). Read these for current API usage,
  test setup, CLI flags and judge-facing presentation patterns. Do not copy code
  from them; write Unqueue's code from the specs and facts.
- `docs/` — local snapshots of the official Stellar docs, SEPs and CAPs we rely
  on. The canonical URLs are listed in [`../docs/SOURCES.md`](../docs/SOURCES.md).

Rule: if an API, flag, version or address is not verified in
[`../docs/VERIFIED-FACTS.md`](../docs/VERIFIED-FACTS.md) or a source linked from
[`../docs/SOURCES.md`](../docs/SOURCES.md), do not put it in the codebase. Verify
it first, then record it.
