// 프로젝트 안 해석 파일(reading.md) 읽기·쓰기.
//  - 읽기: 문서를 열자마자 이 파일의 해석을 바로 쓴다 (AI 를 다시 부르지 않는다)
//  - 쓰기: AI 가 새로 준비한 것을 합치고, 원고에서 사라진 문장은 지운다. 바뀐 게 있을 때만 쓴다
import logger from '@overleaf/logger'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import EditorController from '../../../../app/src/Features/Editor/EditorController.mjs'
import { mergeReading, parseReading, READING_PATH, renderReading } from './ReadingNotes.mjs'

const SOURCE = 'paper-reading'
const TEXT_DOC = /\.(tex|md|markdown|txt|ltx)$/i

async function load(projectId, { flush }) {
  if (flush) await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
  const docs = await ProjectEntityHandler.promises.getAllDocs(projectId)
  let readingText = null
  let readingId = null
  const parts = []
  for (const path of Object.keys(docs).sort()) {
    const text = (docs[path].lines || []).join('\n')
    if (path === READING_PATH) {
      readingText = text
      readingId = docs[path]._id
    } else if (TEXT_DOC.test(path)) parts.push(text)
  }
  return { readingText, readingId, docsText: parts.join('\n\n') }
}

/** reading.md 의 해석 (없으면 빈 것) */
export async function readReading(projectId) {
  const { readingText } = await load(projectId, { flush: false })
  return parseReading(readingText || '')
}

const chains = new Map()

/**
 * AI 준비 결과(prepared)를 reading.md 에 합쳐 쓴다. 한 프로젝트에 하나씩 차례로.
 * @returns {Promise<{sentences, words, written: boolean}>}
 */
export function persistReading(projectId, userId, prepared) {
  const prev = chains.get(projectId) || Promise.resolve()
  const next = prev
    .catch(() => {})
    .then(async () => {
      const { readingText, readingId, docsText } = await load(projectId, { flush: true })
      const merged = mergeReading(parseReading(readingText || ''), prepared, docsText)
      const text = renderReading(merged, merged.order)
      let written = false
      // 해석할 문장이 하나도 없으면 파일을 새로 만들지 않는다
      if (text !== readingText && (readingText != null || merged.order.length)) {
        if (readingId) {
          // 있는 파일은 변경 추적 없이 바꾼다: 기계가 쓰는 해석 파일이다. 변경 추적이 켜진 사용자로 쓰면
          // 문장마다 추적 변경이 생기고, 전체 재번역처럼 크게 바뀌면 document-updater 의 한도(2000개)를
          // 넘어 "too many comments or tracked changes" 로 저장이 실패한다
          await DocumentUpdaterHandler.promises.setDocument(
            projectId,
            readingId,
            userId,
            text.split('\n'),
            SOURCE,
            false
          )
        } else {
          await EditorController.promises.upsertDocWithPath(
            projectId,
            READING_PATH,
            text.split('\n'),
            SOURCE,
            userId
          )
        }
        written = true
        logger.debug({ projectId, sentences: merged.order.length }, 'paper-reading: written')
      }
      return { sentences: merged.sentences, words: merged.words, written }
    })
  chains.set(projectId, next)
  next.finally(() => {
    if (chains.get(projectId) === next) chains.delete(projectId)
  }).catch(() => {})
  return next
}
