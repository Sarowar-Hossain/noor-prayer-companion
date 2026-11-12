import { useId } from 'react'
import { prayerMethodCatalog } from '@/services/prayer/methods'
import { prayerNames, type HighLatitudeStrategy, type PrayerMethodId, type PrayerSettings } from '@/types/settings'

type CalculationFieldsProps = {
  value: PrayerSettings
  onChange: (value: PrayerSettings) => void
}

export function CalculationFields({ value, onChange }: CalculationFieldsProps) {
  const id = useId()
  const method = prayerMethodCatalog.find(item => item.id === value.methodId)!
  return <div className="calculation-fields">
    <div className="form-field">
      <label htmlFor={`${id}-method`}>Calculation method</label>
      <select id={`${id}-method`} className="form-control" value={value.methodId} onChange={event => onChange({ ...value, methodId: event.target.value as PrayerMethodId })}>{prayerMethodCatalog.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
      <small>{method.parameters}. {method.description}</small>
    </div>
    <div className="form-field">
      <label htmlFor={`${id}-madhab`}>Madhab / Asr rule</label>
      <select id={`${id}-madhab`} className="form-control" value={value.madhab} onChange={event => onChange({ ...value, madhab: event.target.value as PrayerSettings['madhab'] })}>
        <option value="standard">Standard (Shafi&apos;i / Maliki / Hanbali)</option>
        <option value="hanafi">Hanafi</option>
      </select>
      <small>Standard uses the earlier Asr shadow rule; Hanafi produces a later Asr.</small>
    </div>
    <div className="form-field">
      <label htmlFor={`${id}-latitude-rule`}>High-latitude rule</label>
      <select id={`${id}-latitude-rule`} className="form-control" value={value.highLatitudeStrategy} onChange={event => onChange({ ...value, highLatitudeStrategy: event.target.value as HighLatitudeStrategy })}>
        <option value="none">None — fail if a time is undefined</option>
        <option value="middleOfTheNight">Middle of the night</option>
        <option value="seventhOfTheNight">Seventh of the night</option>
        <option value="twilightAngle">Twilight angle</option>
      </select>
      <small>Polar calculations remain unresolved; Noor never invents missing times.</small>
    </div>
    <fieldset className="offset-fieldset">
      <legend>Per-prayer offsets</legend>
      <p>Whole minutes from −120 to +120. Offsets are applied after engine rounding.</p>
      <div className="offset-grid">{prayerNames.map(name => <div className="form-field" key={name}><label htmlFor={`${id}-${name}`}>{name}</label><div className="offset-input"><input id={`${id}-${name}`} aria-label={`${name} offset in minutes`} className="form-control" type="number" min="-120" max="120" step="1" value={value.offsets[name]} onChange={event => onChange({ ...value, offsets: { ...value.offsets, [name]: Number(event.target.value) } })} /><span>min</span></div></div>)}</div>
      {prayerNames.some(name => Math.abs(value.offsets[name]) > 30) && <p className="form-warning" role="alert">An offset exceeds 30 minutes. Compare the preview carefully with your trusted mosque timetable.</p>}
    </fieldset>
  </div>
}
