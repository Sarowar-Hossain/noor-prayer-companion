import { Temporal, toTemporalInstant } from '@js-temporal/polyfill'

const temporalGlobal = globalThis as { Temporal?: typeof Temporal }
temporalGlobal.Temporal ??= Temporal

const temporalDate = Date.prototype as unknown as { toTemporalInstant?: typeof toTemporalInstant }
temporalDate.toTemporalInstant ??= toTemporalInstant

export { Temporal }
