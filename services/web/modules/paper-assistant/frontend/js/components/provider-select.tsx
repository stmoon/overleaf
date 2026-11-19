import { useEffect, useState } from 'react'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import { aiApi, getProvider, Provider, setProvider } from '../util/api'

export function useProvider() {
  const [provider, setState] = useState<Provider>(getProvider)
  const [available, setAvailable] = useState<Record<Provider, boolean> | null>(
    null
  )
  useEffect(() => {
    let cancelled = false
    aiApi
      .status()
      .then(status => {
        if (!cancelled) setAvailable(status.available ? status.providers : null)
      })
      .catch(() => {
        if (!cancelled) setAvailable(null)
      })
    return () => {
      cancelled = true
    }
  }, [])
  const update = (value: Provider) => {
    setProvider(value)
    setState(value)
  }
  return { provider, setProvider: update, available }
}

export default function ProviderSelect({
  provider,
  onChange,
  available,
}: {
  provider: Provider
  onChange: (provider: Provider) => void
  available: Record<Provider, boolean> | null
}) {
  return (
    <OLFormSelect
      size="sm"
      aria-label="AI 모델"
      value={provider}
      onChange={event => onChange(event.target.value as Provider)}
      className="paper-provider-select"
    >
      <option value="anthropic" disabled={available?.anthropic === false}>
        Claude{available?.anthropic === false ? ' (키 없음)' : ''}
      </option>
      <option value="openai" disabled={available?.openai === false}>
        ChatGPT{available?.openai === false ? ' (키 없음)' : ''}
      </option>
    </OLFormSelect>
  )
}
