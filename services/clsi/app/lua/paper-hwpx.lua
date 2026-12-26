-- hwpx 변환용: pypandoc-hwpx 가 다루는 요소(문단·제목·목록·표·그림·각주·링크·굵게 등)만 남도록 문서를 풀어 쓴다.
-- 다루지 못하는 요소는 그대로 두면 내용이 사라지므로, 글자로 바꾸거나 안의 내용만 남긴다.
local figure_no, table_no = 0, 0
-- 본문의 \ref 가 보여 주는 번호 (예: fig:overview → 1.1). 그림·표 설명의 번호를 본문과 맞춘다
local refnum = {}
local counters = { 0, 0, 0, 0, 0, 0 }

local function inlines_of(blocks)
  return pandoc.utils.blocks_to_inlines(blocks or {})
end

local function prefixed(label, inl)
  local out = pandoc.Inlines({ pandoc.Str(label), pandoc.Space() })
  out:extend(inl)
  return out
end

-- 수식: 한글 수식으로 바꿀 수 없어 LaTeX 수식 글을 그대로 둔다 (내용이 사라지지 않게)
function Math(m)
  if m.mathtype == 'DisplayMath' then
    return { pandoc.LineBreak(), pandoc.Str(m.text), pandoc.LineBreak() }
  end
  return pandoc.Str(m.text)
end

function Cite(c)
  return c.content
end

function Quoted(q)
  local open, close = '“', '”'
  if q.quotetype == 'SingleQuote' then
    open, close = '‘', '’'
  end
  local out = pandoc.Inlines({ pandoc.Str(open) })
  out:extend(q.content)
  out:insert(pandoc.Str(close))
  return out
end

function Span(s)
  return s.content
end

function SmallCaps(s)
  return s.content
end

function Strikeout(s)
  return s.content
end

function RawInline()
  return {}
end

function RawBlock()
  return {}
end

function HorizontalRule()
  return {}
end

function Div(d)
  return d.content
end

function BlockQuote(b)
  return b.content
end

function LineBlock(l)
  local out = {}
  for _, line in ipairs(l.content) do
    table.insert(out, pandoc.Para(line))
  end
  return out
end

function DefinitionList(dl)
  local out = {}
  for _, item in ipairs(dl.content) do
    table.insert(out, pandoc.Para({ pandoc.Strong(item[1]) }))
    for _, def in ipairs(item[2]) do
      for _, b in ipairs(def) do
        table.insert(out, b)
      end
    end
  end
  return out
end

-- 그림: 그림 + 아래에 "그림 n. 설명"
function Figure(f)
  local out = {}
  for _, b in ipairs(f.content) do
    table.insert(out, b)
  end
  local cap = inlines_of(f.caption.long)
  if #cap > 0 then
    figure_no = figure_no + 1
    local n = refnum[f.identifier] or tostring(figure_no)
    table.insert(out, pandoc.Para(prefixed('그림 ' .. n .. '.', cap)))
  end
  return out
end

-- 표: 위에 "표 n. 설명"
function Table(t)
  local cap = inlines_of(t.caption.long)
  if #cap == 0 then
    return t
  end
  table_no = table_no + 1
  t.caption.long = {}
  local n = refnum[t.identifier] or tostring(table_no)
  return { pandoc.Para(prefixed('표 ' .. n .. '.', cap)), t }
end

-- 장절 번호를 제목 앞에 적는다 (한글 쪽에는 자동 번호가 없다)
function Header(h)
  if h.classes:includes('unnumbered') or h.level > 6 then
    return h
  end
  counters[h.level] = counters[h.level] + 1
  for i = h.level + 1, 6 do
    counters[i] = 0
  end
  local first = 1
  while first < h.level and counters[first] == 0 do
    first = first + 1
  end
  local parts = {}
  for i = first, h.level do
    table.insert(parts, tostring(counters[i]))
  end
  h.content = prefixed(table.concat(parts, '.'), h.content)
  return h
end

-- 먼저 본문의 참조 번호를 모으고, 그다음 풀어 쓴다
local collect = {
  Link = function(l)
    local id = l.target:match('^#(.+)$')
    local text = pandoc.utils.stringify(l.content)
    if id and text:match('^[%d%.]+$') and not refnum[id] then
      refnum[id] = text
    end
  end,
}

local rewrite = {
  Math = Math, Cite = Cite, Quoted = Quoted, Span = Span, SmallCaps = SmallCaps, Strikeout = Strikeout,
  RawInline = RawInline, RawBlock = RawBlock, HorizontalRule = HorizontalRule, Div = Div,
  BlockQuote = BlockQuote, LineBlock = LineBlock, DefinitionList = DefinitionList,
  Figure = Figure, Table = Table, Header = Header,
}

return { collect, rewrite }
