// AI 패널: 문단 수정(지시 → 전후 비교 → 수락/거절)과 질문·답변
import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import { aiApi, errorMessage } from '../util/api'
import { editorBridge, SelectionInfo } from '../util/editor-bridge'
import ProviderSelect, { useProvider } from './provider-select'
import WordDiff from './word-diff'

const QUICK_INSTRUCTIONS = [
  '문법과 어색한 표현을 교정해 줘',
  '학술 논문 문체로 더 자연스럽게 다듬어 줘',
  '의미는 유지하고 더 간결하게 줄여 줘',
  '한국어를 학술 영어로 번역해 줘',
  '논리 흐름이 잘 보이도록 문장 순서를 정리해 줘',
]

type Proposal = {
  original: SelectionInfo
  instruction: string
  text: string
  model: string
}

type ChatMessage = { role: 'user' | 'assistant'; content: string }

function useEditorSelection() {
  useSyncExternalStore(editorBridge.subscribe, editorBridge.getVersion)
  return editorBridge.getSelection()
}

function RewriteTab({ provider }: { provider: 'anthropic' | 'openai' }) {
  const selection = useEditorSelection()
  const [instruction, setInstruction] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const run = useCallback(
    async (instructionText: string, target: SelectionInfo | null) => {
      if (!target || !instructionText.trim()) return
      setLoading(true)
      setError(null)
      setNotice(null)
      try {
        const result = await aiApi.rewrite({
          provider,
          instruction: instructionText.trim(),
          text: target.text,
          context: editorBridge.getContextAround(target.from, target.to),
          format: editorBridge.getFormat(),
        })
        setProposal({
          original: target,
          instruction: instructionText.trim(),
          text: result.text,
          model: result.model,
        })
      } catch (err) {
        setError(errorMessage(err))
      } finally {
        setLoading(false)
      }
    },
    [provider]
  )

  const accept = () => {
    if (!proposal) return
    const ok = editorBridge.replaceRange(
      proposal.original.from,
      proposal.original.to,
      proposal.original.text,
      proposal.text
    )
    if (ok) {
      setProposal(null)
      setNotice('수정 내용을 반영했습니다. (Ctrl+Z 로 되돌릴 수 있습니다)')
    } else {
      setError(
        '원래 문단이 그 사이에 바뀌어 반영하지 못했습니다. 다시 선택해서 실행하세요.'
      )
    }
  }

  return (
    <div className="paper-ai-tab">
      <div className="paper-section-label">선택한 문단</div>
      {selection ? (
        <div className="paper-selection-preview">
          {selection.text.length > 600
            ? selection.text.slice(0, 600) + '…'
            : selection.text}
        </div>
      ) : (
        <div className="paper-muted">
          편집기에서 고칠 문단을 선택하세요. (단어 위에서 Ctrl/⌘ 를 누른 채
          마우스를 올리면 뜻을 볼 수 있습니다)
        </div>
      )}

      <div className="paper-quick-instructions">
        {QUICK_INSTRUCTIONS.map(text => (
          <button
            key={text}
            type="button"
            className="paper-chip"
            disabled={!selection || loading}
            onClick={() => {
              setInstruction(text)
              run(text, selection)
            }}
          >
            {text}
          </button>
        ))}
      </div>

      <OLFormControl
        as="textarea"
        rows={3}
        value={instruction}
        placeholder="이렇게 바꿔라: 예) 두 번째 문장을 수동태 대신 능동태로"
        onChange={event => setInstruction(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            run(instruction, selection)
          }
        }}
      />
      <div className="paper-actions">
        <OLButton
          variant="primary"
          size="sm"
          disabled={!selection || !instruction.trim()}
          isLoading={loading}
          loadingLabel="수정 중…"
          onClick={() => run(instruction, selection)}
        >
          수정 제안 받기
        </OLButton>
      </div>

      {error && <div className="paper-error">{error}</div>}
      {notice && <div className="paper-notice">{notice}</div>}

      {proposal && (
        <div className="paper-proposal">
          <div className="paper-section-label">
            변경 전후 비교{' '}
            <span className="paper-muted">({proposal.model})</span>
          </div>
          <WordDiff before={proposal.original.text} after={proposal.text} />
          <div className="paper-actions">
            <OLButton variant="primary" size="sm" onClick={accept}>
              수락
            </OLButton>
            <OLButton
              variant="secondary"
              size="sm"
              onClick={() => setProposal(null)}
            >
              거절
            </OLButton>
            <OLButton
              variant="ghost"
              size="sm"
              disabled={loading}
              onClick={() => run(proposal.instruction, proposal.original)}
            >
              다시 제안
            </OLButton>
          </div>
        </div>
      )}
    </div>
  )
}

function ChatTab({ provider }: { provider: 'anthropic' | 'openai' }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [includeDoc, setIncludeDoc] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const send = async () => {
    const content = input.trim()
    if (!content || loading) return
    const next: ChatMessage[] = [...messages, { role: 'user', content }]
    setMessages(next)
    setInput('')
    setLoading(true)
    setError(null)
    try {
      const result = await aiApi.chat({
        provider,
        messages: next,
        context: includeDoc ? editorBridge.getDocText() : undefined,
      })
      setMessages([...next, { role: 'assistant', content: result.text }])
      requestAnimationFrame(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
      })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="paper-ai-tab paper-chat">
      <div className="paper-chat-messages" ref={listRef}>
        {messages.length === 0 && (
          <div className="paper-muted">
            논문에 대해 무엇이든 물어보세요. 답변은 커서 위치에 바로 넣을 수
            있습니다.
          </div>
        )}
        {messages.map((message, i) => (
          <div
            key={i}
            className={`paper-chat-message paper-chat-${message.role}`}
          >
            <div className="paper-chat-content">{message.content}</div>
            {message.role === 'assistant' && (
              <div className="paper-actions">
                <OLButton
                  variant="ghost"
                  size="sm"
                  onClick={() => editorBridge.insertAtCursor(message.content)}
                >
                  커서 위치에 넣기
                </OLButton>
                <OLButton
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    navigator.clipboard?.writeText(message.content)
                  }
                >
                  복사
                </OLButton>
              </div>
            )}
          </div>
        ))}
        {loading && <div className="paper-muted">답변을 기다리는 중…</div>}
      </div>
      {error && <div className="paper-error">{error}</div>}
      <label className="paper-checkbox">
        <input
          type="checkbox"
          checked={includeDoc}
          onChange={event => setIncludeDoc(event.target.checked)}
        />{' '}
        현재 문서를 맥락으로 함께 보내기
      </label>
      <OLFormControl
        as="textarea"
        rows={3}
        value={input}
        placeholder="질문 (Ctrl/⌘+Enter 로 보내기)"
        onChange={event => setInput(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            send()
          }
        }}
      />
      <div className="paper-actions">
        <OLButton
          variant="primary"
          size="sm"
          disabled={!input.trim()}
          isLoading={loading}
          loadingLabel="보내는 중…"
          onClick={send}
        >
          보내기
        </OLButton>
        {messages.length > 0 && (
          <OLButton variant="ghost" size="sm" onClick={() => setMessages([])}>
            대화 지우기
          </OLButton>
        )}
      </div>
    </div>
  )
}

export default function PaperAiPanel() {
  const [tab, setTab] = useState<'rewrite' | 'chat'>('rewrite')
  const { provider, setProvider, available } = useProvider()

  return (
    <div className="paper-panel">
      <RailPanelHeader
        title="AI 도우미"
        actions={
          <ProviderSelect
            provider={provider}
            onChange={setProvider}
            available={available}
          />
        }
      />
      <div className="paper-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'rewrite'}
          className={tab === 'rewrite' ? 'active' : ''}
          onClick={() => setTab('rewrite')}
        >
          문단 수정
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'chat'}
          className={tab === 'chat' ? 'active' : ''}
          onClick={() => setTab('chat')}
        >
          질문
        </button>
      </div>
      <div className="paper-panel-body">
        {/* 탭을 바꿔도 대화 내용이 남도록 둘 다 마운트해 둔다 */}
        <div hidden={tab !== 'rewrite'}>
          <RewriteTab provider={provider} />
        </div>
        <div hidden={tab !== 'chat'}>
          <ChatTab provider={provider} />
        </div>
      </div>
    </div>
  )
}
