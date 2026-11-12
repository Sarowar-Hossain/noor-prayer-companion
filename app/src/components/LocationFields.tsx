import { useId, useRef, useState } from 'react'
import { MapPin, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { locationFromCity, searchCities } from '@/data/cities'
import { isValidTimeZone } from '@/services/prayer/prayerEngine'
import type { LocationProfile } from '@/types/settings'

type LocationFieldsProps = {
  initialLocation: LocationProfile | null
  onChange: (location: LocationProfile | null, error: string | null) => void
}

type CoordinateFields = {
  label: string
  latitude: string
  longitude: string
  timeZone: string
}

function fieldsFromLocation(location: LocationProfile | null): CoordinateFields {
  return {
    label: location?.label ?? '',
    latitude: location?.latitude.toString() ?? '',
    longitude: location?.longitude.toString() ?? '',
    timeZone: location?.timeZone ?? '',
  }
}

export function LocationFields({ initialLocation, onChange }: LocationFieldsProps) {
  const id = useId()
  const manualId = useRef(initialLocation?.source === 'manual_coordinates' ? initialLocation.id : `manual-${id.replace(/:/g, '')}`)
  const [query, setQuery] = useState('')
  const [showResults, setShowResults] = useState(false)
  const [fields, setFields] = useState<CoordinateFields>(() => fieldsFromLocation(initialLocation))
  const results = showResults ? searchCities(query).slice(0, 6) : []

  const updateManualField = (field: keyof CoordinateFields, value: string) => {
    const next = { ...fields, [field]: value }
    setFields(next)
    const latitude = Number(next.latitude)
    const longitude = Number(next.longitude)
    let error: string | null = null
    if (!next.label.trim()) error = 'Enter a name for this prayer location.'
    else if (!next.latitude.trim() || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) error = 'Latitude must be a number from -90 to 90.'
    else if (!next.longitude.trim() || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) error = 'Longitude must be a number from -180 to 180.'
    else if (!isValidTimeZone(next.timeZone.trim())) error = 'Enter a valid IANA time zone, such as Asia/Shanghai.'
    if (error) {
      onChange(null, error)
      return
    }
    onChange({
      id: manualId.current,
      label: next.label.trim(),
      latitude,
      longitude,
      timeZone: next.timeZone.trim(),
      source: 'manual_coordinates',
      updatedAt: new Date().toISOString(),
    }, null)
  }

  return <div className="location-fields">
    <div className="form-field city-search-field">
      <label htmlFor={`${id}-search`}>Search the offline city catalog</label>
      <div className="search-input"><Search aria-hidden="true" /><input id={`${id}-search`} className="form-control" value={query} onFocus={() => setShowResults(true)} onChange={event => { setQuery(event.target.value); setShowResults(true) }} placeholder="City, region, country, or time zone" autoComplete="off" /></div>
      <small>No network request is made. You can also enter any coordinates below.</small>
    </div>
    {results.length > 0 && <div className="city-results" aria-label="Matching cities">{results.map(city => <Button type="button" variant="outline" className="city-result" key={city.id} onClick={() => {
      const location = locationFromCity(city)
      setFields(fieldsFromLocation(location))
      setQuery('')
      setShowResults(false)
      onChange(location, null)
    }}><MapPin aria-hidden="true" /><span><strong>{city.city}, {city.region}</strong><small>{city.country} · {city.timeZone}</small><small>{city.latitude.toFixed(4)}, {city.longitude.toFixed(4)}</small></span></Button>)}</div>}
    {showResults && query.trim() && results.length === 0 && <p className="form-note" role="status">No catalog match. Use manual coordinates and an IANA time zone below.</p>}
    <fieldset className="coordinate-fieldset">
      <legend>Manual location</legend>
      <div className="form-field form-field-wide"><label htmlFor={`${id}-label`}>Location name</label><input id={`${id}-label`} className="form-control" value={fields.label} onChange={event => updateManualField('label', event.target.value)} placeholder="e.g. My prayer location" autoComplete="off" /></div>
      <div className="form-field"><label htmlFor={`${id}-latitude`}>Latitude</label><input id={`${id}-latitude`} className="form-control" type="number" min="-90" max="90" step="any" value={fields.latitude} onChange={event => updateManualField('latitude', event.target.value)} placeholder="30.5928" /></div>
      <div className="form-field"><label htmlFor={`${id}-longitude`}>Longitude</label><input id={`${id}-longitude`} className="form-control" type="number" min="-180" max="180" step="any" value={fields.longitude} onChange={event => updateManualField('longitude', event.target.value)} placeholder="114.3055" /></div>
      <div className="form-field form-field-wide"><label htmlFor={`${id}-timezone`}>IANA time zone</label><input id={`${id}-timezone`} className="form-control" value={fields.timeZone} onChange={event => updateManualField('timeZone', event.target.value)} placeholder="Asia/Shanghai" autoComplete="off" spellCheck={false} /><small>Required. Noor does not assume the computer and prayer city share a zone.</small></div>
    </fieldset>
  </div>
}
