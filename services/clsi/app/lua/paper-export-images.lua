-- 문서 변환(docx·hwpx)용: \includegraphics 의 그림을 Word·한글이 읽을 수 있게 한다.
--  - 확장자 없이 쓴 이름(\includegraphics{fig})은 실제 파일을 찾는다 (figures/ 같은 흔한 폴더도)
--  - PDF 그림은 PNG 로 바꾼다 (Word·한글은 PDF 그림을 넣지 못한다)
local function exists(p)
  local f = io.open(p, 'rb')
  if f then
    f:close()
    return true
  end
  return false
end

local EXTS = { '', '.png', '.jpg', '.jpeg', '.gif', '.pdf', '.eps' }
local DIRS = { '', 'figures/', 'figure/', 'figs/', 'fig/', 'images/', 'img/' }

local function resolve(src)
  for _, d in ipairs(DIRS) do
    for _, e in ipairs(EXTS) do
      local p = d .. src .. e
      if exists(p) then
        return p
      end
    end
  end
  return src
end

local function pdf_to_png(src)
  local base = '.paper-export/' .. src:gsub('[/\\]', '_'):gsub('%.[%w]+$', '')
  local out = base .. '.png'
  if not exists(out) then
    os.execute('mkdir -p .paper-export')
    pcall(pandoc.pipe, 'pdftoppm', { '-png', '-r', '200', '-singlefile', src, base }, '')
  end
  return exists(out) and out or src
end

function Image(img)
  local src = resolve(img.src)
  if (src:lower():match('%.[%w]+$') or '') == '.pdf' then
    src = pdf_to_png(src)
  end
  img.src = src
  return img
end
