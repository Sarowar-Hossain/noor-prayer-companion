import type { LocationProfile } from '@/types/settings'

export interface CityRecord {
  id: string
  city: string
  region: string
  country: string
  latitude: number
  longitude: number
  timeZone: string
}

// Small curated offline catalog. Manual coordinates and IANA zones support every
// other location without a network request or a country-based method assumption.
export const cityCatalog: readonly CityRecord[] = [
  { id: 'wuhan-cn', city: 'Wuhan', region: 'Hubei', country: 'China', latitude: 30.5928, longitude: 114.3055, timeZone: 'Asia/Shanghai' },
  { id: 'beijing-cn', city: 'Beijing', region: 'Beijing', country: 'China', latitude: 39.9042, longitude: 116.4074, timeZone: 'Asia/Shanghai' },
  { id: 'shanghai-cn', city: 'Shanghai', region: 'Shanghai', country: 'China', latitude: 31.2304, longitude: 121.4737, timeZone: 'Asia/Shanghai' },
  { id: 'guangzhou-cn', city: 'Guangzhou', region: 'Guangdong', country: 'China', latitude: 23.1291, longitude: 113.2644, timeZone: 'Asia/Shanghai' },
  { id: 'shenzhen-cn', city: 'Shenzhen', region: 'Guangdong', country: 'China', latitude: 22.5431, longitude: 114.0579, timeZone: 'Asia/Shanghai' },
  { id: 'chengdu-cn', city: 'Chengdu', region: 'Sichuan', country: 'China', latitude: 30.5728, longitude: 104.0668, timeZone: 'Asia/Shanghai' },
  { id: 'hong-kong-hk', city: 'Hong Kong', region: 'Hong Kong', country: 'China', latitude: 22.3193, longitude: 114.1694, timeZone: 'Asia/Hong_Kong' },
  { id: 'dhaka-bd', city: 'Dhaka', region: 'Dhaka', country: 'Bangladesh', latitude: 23.8103, longitude: 90.4125, timeZone: 'Asia/Dhaka' },
  { id: 'mecca-sa', city: 'Mecca', region: 'Makkah', country: 'Saudi Arabia', latitude: 21.3891, longitude: 39.8579, timeZone: 'Asia/Riyadh' },
  { id: 'medina-sa', city: 'Medina', region: 'Al Madinah', country: 'Saudi Arabia', latitude: 24.5247, longitude: 39.5692, timeZone: 'Asia/Riyadh' },
  { id: 'dubai-ae', city: 'Dubai', region: 'Dubai', country: 'United Arab Emirates', latitude: 25.2048, longitude: 55.2708, timeZone: 'Asia/Dubai' },
  { id: 'istanbul-tr', city: 'Istanbul', region: 'Istanbul', country: 'Turkey', latitude: 41.0082, longitude: 28.9784, timeZone: 'Europe/Istanbul' },
  { id: 'karachi-pk', city: 'Karachi', region: 'Sindh', country: 'Pakistan', latitude: 24.8607, longitude: 67.0011, timeZone: 'Asia/Karachi' },
  { id: 'lahore-pk', city: 'Lahore', region: 'Punjab', country: 'Pakistan', latitude: 31.5204, longitude: 74.3587, timeZone: 'Asia/Karachi' },
  { id: 'delhi-in', city: 'Delhi', region: 'Delhi', country: 'India', latitude: 28.6139, longitude: 77.209, timeZone: 'Asia/Kolkata' },
  { id: 'mumbai-in', city: 'Mumbai', region: 'Maharashtra', country: 'India', latitude: 19.076, longitude: 72.8777, timeZone: 'Asia/Kolkata' },
  { id: 'singapore-sg', city: 'Singapore', region: 'Singapore', country: 'Singapore', latitude: 1.3521, longitude: 103.8198, timeZone: 'Asia/Singapore' },
  { id: 'kuala-lumpur-my', city: 'Kuala Lumpur', region: 'Federal Territory', country: 'Malaysia', latitude: 3.139, longitude: 101.6869, timeZone: 'Asia/Kuala_Lumpur' },
  { id: 'jakarta-id', city: 'Jakarta', region: 'Jakarta', country: 'Indonesia', latitude: -6.2088, longitude: 106.8456, timeZone: 'Asia/Jakarta' },
  { id: 'cairo-eg', city: 'Cairo', region: 'Cairo', country: 'Egypt', latitude: 30.0444, longitude: 31.2357, timeZone: 'Africa/Cairo' },
  { id: 'london-gb', city: 'London', region: 'England', country: 'United Kingdom', latitude: 51.5074, longitude: -0.1278, timeZone: 'Europe/London' },
  { id: 'paris-fr', city: 'Paris', region: 'Île-de-France', country: 'France', latitude: 48.8566, longitude: 2.3522, timeZone: 'Europe/Paris' },
  { id: 'berlin-de', city: 'Berlin', region: 'Berlin', country: 'Germany', latitude: 52.52, longitude: 13.405, timeZone: 'Europe/Berlin' },
  { id: 'new-york-us', city: 'New York', region: 'New York', country: 'United States', latitude: 40.7128, longitude: -74.006, timeZone: 'America/New_York' },
  { id: 'toronto-ca', city: 'Toronto', region: 'Ontario', country: 'Canada', latitude: 43.6532, longitude: -79.3832, timeZone: 'America/Toronto' },
  { id: 'los-angeles-us', city: 'Los Angeles', region: 'California', country: 'United States', latitude: 34.0522, longitude: -118.2437, timeZone: 'America/Los_Angeles' },
  { id: 'sydney-au', city: 'Sydney', region: 'New South Wales', country: 'Australia', latitude: -33.8688, longitude: 151.2093, timeZone: 'Australia/Sydney' },
]

export function searchCities(query: string): readonly CityRecord[] {
  const normalized = query.trim().toLocaleLowerCase()
  if (!normalized) return cityCatalog.slice(0, 6)
  return cityCatalog.filter(city =>
    `${city.city} ${city.region} ${city.country} ${city.timeZone}`.toLocaleLowerCase().includes(normalized),
  )
}

export function locationFromCity(city: CityRecord, updatedAt = new Date().toISOString()): LocationProfile {
  return {
    ...city,
    label: `${city.city}, ${city.region}, ${city.country}`,
    source: 'manual_city',
    updatedAt,
  }
}
