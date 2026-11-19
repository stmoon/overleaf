import { useState } from 'react'
import type { DiffFile } from '../util/api'

const STATUS_LABEL: Record<string, string> = {
  A: '추가',
  M: '수정',
  D: '삭제',
  R: '이름 변경',
}

function FileDiff({ file }: { file: DiffFile }) {
  const [open, setOpen] = useState(file.hunks.length > 0 && !file.binary)
  return (
    <div className="paper-diff-file">
      <button
        type="button"
        className="paper-diff-file-header"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
      >
        <span className={`paper-diff-status paper-diff-status-${file.status}`}>
          {STATUS_LABEL[file.status] || file.status}
        </span>
        <span className="paper-diff-path">{file.path}</span>
      </button>
      {open &&
        (file.binary ? (
          <div className="paper-diff-binary">
            바이너리 파일 (내용 비교 생략)
          </div>
        ) : (
          <div className="paper-diff-hunks">
            {file.hunks.map((hunk, i) => (
              <div key={i} className="paper-diff-hunk">
                <div className="paper-diff-hunk-header">{hunk.header}</div>
                {hunk.lines.map((line, j) => (
                  <div
                    key={j}
                    className={`paper-diff-line paper-diff-${line.type}`}
                  >
                    <span className="paper-diff-sign">
                      {line.type === 'add'
                        ? '+'
                        : line.type === 'del'
                          ? '−'
                          : ' '}
                    </span>
                    <span className="paper-diff-text">{line.text || ' '}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}
    </div>
  )
}

export default function DiffView({ files }: { files: DiffFile[] }) {
  if (files.length === 0) {
    return <div className="paper-muted">변경 사항이 없습니다.</div>
  }
  return (
    <div className="paper-diff">
      {files.map(file => (
        <FileDiff key={file.path} file={file} />
      ))}
    </div>
  )
}
