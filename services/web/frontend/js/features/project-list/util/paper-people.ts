// paper-assistant: 프로젝트 목록의 소유자·참여자 (연구실 구성원 이름·구분·얼굴 사진)
import { useEffect, useSyncExternalStore } from 'react'
import { getJSON } from '@/infrastructure/fetch-json'

export type PaperPerson = {
  name: string
  nameEn: string | null
  role: string | null
  photo: string | null
  email: string
}
type Data = {
  projects: Record<string, { owner: string | null; members: string[] }>
  people: Record<string, PaperPerson>
}

let data: Data | null = null
let loading = false
const listeners = new Set<() => void>()

function load() {
  if (loading || data) return
  loading = true
  getJSON<Data>('/paper/people/projects')
    .then(d => {
      data = d
      listeners.forEach(l => l())
    })
    .catch(() => {})
    .finally(() => {
      loading = false
    })
}

export function usePaperPeople() {
  useEffect(load, [])
  return useSyncExternalStore(
    l => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => data
  )
}
