# ADR 0002: Stable occurrence identity and scheduling decisions

- Status: Accepted and implemented in the Rust coordinator; native policy, persistence, and recovery tests pass
- Date: 2026-11-10

## Decision

Separate the identity of a real-world prayer from its mutable trigger instant.

`occurrenceKey = locationProfileId | serviceLocalDate | prayerName`

Persist `scheduledInstant` and the schedule revision separately as event metadata. Once an occurrence has a handled outcome (`playing`, `stopped`, `completed`, `missed`, or `failed`), changing its offset/method cannot dispatch it again. A location change creates a different occurrence identity and therefore requires an explicit product warning if automatic adhan is enabled; it must not silently replay stale audio.

At each reconciliation, select the next eligible future occurrence. A trigger is playable only when `0 <= now - effectiveInstant <= 60 seconds` and master/prayer/mute checks pass. A past unhandled occurrence becomes `missed`; startup never backfills audio. Disabled occurrences are not consumed, so enabling within tolerance can still play them.

A dispatch transaction atomically checks eligibility, writes the attempt/outcome record, and claims the in-memory occurrence before starting audio. This design must be implemented with a single writer and durable atomic persistence; the JavaScript proof tests policy only, not crash consistency.

## Rationale

Including the effective trigger in the dedup key would replay an already handled prayer after a small offset change. Omitting location/date would suppress legitimate prayers. Stable identity solves both while retaining trigger history for diagnostics.

## Executable verification

`proofs/domain` covers eligible play, duplicate suppression, late-start miss, disabled behavior, edited-time replay suppression, and location/date identity. Crash recovery and cross-process atomicity remain native proof requirements.
