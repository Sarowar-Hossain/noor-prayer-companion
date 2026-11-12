import type { PrayerMethodId } from '@/types/settings'

export const prayerMethodCatalog: ReadonlyArray<{
  id: PrayerMethodId
  name: string
  description: string
  parameters: string
}> = [
  {
    id: 'muslimWorldLeague',
    name: 'Muslim World League',
    description: 'A widely used angle-based method. Review it against your local mosque timetable.',
    parameters: 'Fajr 18° · Isha 17°',
  },
  {
    id: 'karachi',
    name: 'University of Islamic Sciences, Karachi',
    description: 'Uses the same twilight angle for Fajr and Isha.',
    parameters: 'Fajr 18° · Isha 18°',
  },
  {
    id: 'ummAlQura',
    name: 'Umm al-Qura University, Makkah',
    description: 'Isha is calculated as a fixed interval after Maghrib. Ramadan-specific adjustments are not inferred.',
    parameters: 'Fajr 18.5° · Isha 90 min after Maghrib',
  },
  {
    id: 'egyptian',
    name: 'Egyptian General Authority of Survey',
    description: 'Uses an earlier Fajr angle and a distinct Isha angle.',
    parameters: 'Fajr 19.5° · Isha 17.5°',
  },
  {
    id: 'singapore',
    name: 'Singapore',
    description: 'Angle-based method used in Singapore and parts of Southeast Asia.',
    parameters: 'Fajr 20° · Isha 18°',
  },
  {
    id: 'moonsightingCommittee',
    name: 'Moonsighting Committee',
    description: 'Uses seasonal adjustments and an automatic high-latitude approximation at or above 55° latitude.',
    parameters: 'Fajr 18° · Isha 18° · seasonal Isha',
  },
  {
    id: 'northAmerica',
    name: 'North America (ISNA)',
    description: 'An angle-based method for North America; Moonsighting Committee is also available.',
    parameters: 'Fajr 15° · Isha 15°',
  },
  {
    id: 'turkey',
    name: 'Turkey (Diyanet approximation)',
    description: 'An approximation of the Diyanet method; accuracy can differ outside Turkey.',
    parameters: 'Engine-provided Diyanet approximation',
  },
]
