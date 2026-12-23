// 프로젝트 목록 왼쪽 "템플릿" (원래 "태그 정리" 자리): 누르면 그 양식으로 새 프로젝트를 만들어 연다
import { useEffect, useState } from 'react'
import { FileText } from '@phosphor-icons/react'
import { getJSON, postJSON } from '@/infrastructure/fetch-json'

type Template = { id: string; title: string; description: string; defaultName: string }

export default function TemplatesList() {
  const [templates, setTemplates] = useState<Template[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    getJSON<{ templates: Template[] }>('/paper/templates')
      .then(r => setTemplates(r.templates))
      .catch(() => setTemplates([]))
  }, [])

  const create = async (t: Template) => {
    if (busy) return
    const name = window.prompt(`${t.title} 양식으로 새 프로젝트를 만듭니다.\n프로젝트 이름:`, t.defaultName)
    if (name == null || !name.trim()) return
    setBusy(t.id)
    setError('')
    try {
      const r = await postJSON<{ project_id: string }>(`/paper/templates/${t.id}/new`, { body: { name: name.trim() } })
      window.location.assign(`/project/${r.project_id}`)
    } catch (err: any) {
      setBusy(null)
      setError(err?.data?.error || '새 프로젝트를 만들지 못했습니다')
    }
  }

  return (
    <>
      <li className="dropdown-header" aria-hidden="true" data-testid="paper-templates">
        템플릿
      </li>
      {templates == null && (
        <li className="tag">
          <span className="tag-name subdued">불러오는 중…</span>
        </li>
      )}
      {templates?.length === 0 && (
        <li className="tag">
          <span className="tag-name subdued">템플릿이 없습니다</span>
        </li>
      )}
      {templates?.map(t => (
        <li className="tag" key={t.id}>
          <button type="button" className="tag-name" title={t.description} disabled={!!busy} onClick={() => create(t)}>
            <FileText weight="duotone" className="tag-list-icon" />
            <span className="name">{busy === t.id ? `${t.title} 만드는 중…` : t.title}</span>
          </button>
        </li>
      ))}
      {error && (
        <li className="tag">
          <span className="tag-name text-danger">{error}</span>
        </li>
      )}
    </>
  )
}
