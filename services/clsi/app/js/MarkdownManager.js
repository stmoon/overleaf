// 마크다운 루트 문서(main.md)를 컴파일 직전에 저널 양식 LaTeX(main.tex)로 변환한다.
//
// - 변환 규칙은 paper/bin/md2tex.sh 한 곳에 있다 (git-service 의 latexdiff 도 같은 스크립트 사용).
// - 생성된 .tex 는 컴파일 디렉터리에만 존재하는 결과물이다. 프로젝트 원본은 마크다운 하나.
// - LatexRunner 는 이미 main.md → main.tex 로 latexmk 를 돌리도록 되어 있다.
// - 변환에 실패하면 오류 메시지를 담은 .tex 를 대신 만들어, LaTeX 로그 패널에
//   "Package markdown Error" 로 보이게 한다 (서버 오류 대신 일반 컴파일 오류로 처리).
import fsPromises from 'node:fs/promises'
import Path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'

const execFileAsync = promisify(execFile)

const MARKDOWN_RE = /\.(md|markdown)$/i

function isMarkdown(rootResourcePath) {
  return MARKDOWN_RE.test(rootResourcePath || '')
}

function texPathFor(rootResourcePath) {
  // LatexRunner 와 같은 규칙 (확장자만 .tex 로)
  return rootResourcePath.replace(MARKDOWN_RE, '.tex')
}

function md2texCommand() {
  return (
    Settings.markdown?.md2texPath ||
    process.env.MD2TEX_PATH ||
    '/paper/bin/md2tex.sh'
  )
}

// LaTeX 오류 메시지에 넣어도 안전하도록 특수문자를 지운다
function sanitizeForTeX(message) {
  return String(message)
    .replace(/[\\{}%#$&^_~]/g, ' ')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .slice(0, 20)
    .join(' | ')
    .slice(0, 2000)
}

function errorDocument(message) {
  return [
    '\\documentclass{article}',
    '\\begin{document}',
    `\\PackageError{markdown}{${sanitizeForTeX(message)}}{Markdown 을 LaTeX 로 변환하지 못했습니다.}`,
    'Markdown conversion failed.',
    '\\end{document}',
    '',
  ].join('\n')
}

/**
 * 루트 문서가 마크다운이면 변환하고, latexmk 가 실제로 돌릴 .tex 경로를 돌려준다.
 * 마크다운이 아니면 rootResourcePath 를 그대로 돌려준다.
 *
 * @param {string} compileDir
 * @param {string} rootResourcePath
 * @param {Array<{path: string}>} [resourceList]
 * @returns {Promise<{mainFile: string, converted: boolean, ok: boolean}>}
 */
async function convertIfMarkdown(compileDir, rootResourcePath, resourceList) {
  if (!isMarkdown(rootResourcePath)) {
    return { mainFile: rootResourcePath, converted: false, ok: true }
  }
  const texPath = texPathFor(rootResourcePath)
  const input = Path.join(compileDir, rootResourcePath)
  const output = Path.join(compileDir, texPath)
  if (!output.startsWith(compileDir + Path.sep)) {
    throw new Error('invalid markdown root path')
  }

  if (resourceList?.some(resource => resource.path === texPath)) {
    await fsPromises.writeFile(
      output,
      errorDocument(
        `${texPath} 파일이 프로젝트에 이미 있습니다. ${rootResourcePath} 에서 자동 생성되는 파일과 이름이 겹치므로 ${texPath} 의 이름을 바꾸거나 지우세요.`
      )
    )
    return { mainFile: texPath, converted: true, ok: false }
  }

  try {
    await execFileAsync(md2texCommand(), [input, output], {
      cwd: Path.dirname(input),
      timeout: Settings.markdown?.timeoutMs || 60000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, LANG: 'C.UTF-8' },
    })
    return { mainFile: texPath, converted: true, ok: true }
  } catch (err) {
    const message =
      (err.stderr && err.stderr.toString()) ||
      (err.killed ? 'pandoc 변환 시간 초과' : err.message)
    logger.warn(
      { err, compileDir, rootResourcePath },
      'markdown to latex conversion failed'
    )
    await fsPromises.writeFile(output, errorDocument(message))
    return { mainFile: texPath, converted: true, ok: false }
  }
}

export default {
  isMarkdown,
  texPathFor,
  sanitizeForTeX,
  convertIfMarkdown,
}
