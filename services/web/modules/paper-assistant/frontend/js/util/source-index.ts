// 원고(편집기에 열린 LaTeX/Markdown)의 문단·문장 목록과, PDF 에서 누른 곳에 맞는 원고 문장 찾기.
// 해석·단어 뜻은 모두 원고 문장으로 미리 준비한다. PDF 는 위치만 알려 주고,
// 누른 곳 앞뒤 단어를 원고 문장의 단어와 맞춰 어느 문장인지 고른다.
import { Text } from '@codemirror/state'
import { paragraphsOf, SourceParagraph, SourceSentence, wordsOf } from './prep-text'

const cache = new WeakMap<Text, SourceParagraph[]>()

/** 편집기 문서의 문단 (문서가 바뀔 때만 다시 나눈다) */
export function sourceParagraphs(doc: Text) {
  let p = cache.get(doc)
  if (!p) {
    p = paragraphsOf(doc.toString())
    cache.set(doc, p)
  }
  return p
}

type Indexed = { paragraph: SourceParagraph; sentence: SourceSentence; pairs: Set<string>; size: number }
const pairCache = new WeakMap<SourceParagraph[], Indexed[]>()

function pairsOf(words: string[]) {
  const out = new Set<string>()
  for (let i = 0; i + 1 < words.length; i++) out.add(`${words[i]} ${words[i + 1]}`)
  return out
}

function indexed(paragraphs: SourceParagraph[]) {
  let list = pairCache.get(paragraphs)
  if (!list) {
    list = []
    for (const paragraph of paragraphs) {
      for (const sentence of paragraph.sentences) {
        const pairs = pairsOf(wordsOf(sentence.key))
        list.push({ paragraph, sentence, pairs, size: pairs.size })
      }
    }
    pairCache.set(paragraphs, list)
  }
  return list
}

/**
 * PDF 에서 누른 단어 앞뒤 글(around)과 가장 많이 겹치는 원고 문장.
 * 수식·인용·명령은 양쪽에서 빠지므로 남은 영어 단어 두 개씩의 짝으로 비교한다.
 */
export function matchSource(paragraphs: SourceParagraph[], around: string) {
  const pairs = pairsOf(wordsOf(around))
  if (pairs.size < 2) return null
  let best: Indexed | null = null
  let bestScore = 0
  for (const item of indexed(paragraphs)) {
    let hit = 0
    for (const p of pairs) if (item.pairs.has(p)) hit++
    // 겹친 짝 수가 같으면 짧은 문장(더 정확히 맞은 것)
    const score = hit + (item.size ? hit / item.size : 0)
    if (hit >= 2 && score > bestScore) {
      best = item
      bestScore = score
    }
  }
  return best ? { paragraph: best.paragraph, sentence: best.sentence, score: bestScore } : null
}
