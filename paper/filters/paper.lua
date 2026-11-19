--[[
  paper.lua — 마크다운 논문용 pandoc 필터

  1. 인용:      [@key], [@a; @b], @key        → \cite{key}, \cite{a,b}
  2. 상호참조:  @fig:x  @tbl:x  @eq:x  @sec:x → Fig.~\ref{fig:x} 등
  3. 수식 번호: $$ ... $$ {#eq:x}              → equation 환경 + \label
  4. 표:        파이프/그리드 표                → table + tabular (2단 양식에서 longtable 불가)
  5. 그림:      ![캡션](a.png){#fig:x .wide}    → figure* (2단 전체 폭)
  6. 메타:      bibliography: refs.bib          → bibfiles: refs (\bibliography 용)
]]

local XREF = {
  fig = { 'Fig.~\\ref{%s}', 'Figs.~' },
  tbl = { 'Table~\\ref{%s}', 'Tables~' },
  eq = { '(\\ref{%s})', 'Eqs.~' },
  sec = { 'Section~\\ref{%s}', 'Sections~' },
}

local function xref_kind(id)
  local prefix = id:match('^(%a+):')
  if prefix and XREF[prefix] then
    return prefix
  end
  return nil
end

local function raw(s)
  return pandoc.RawInline('latex', s)
end

function Cite(el)
  local refs, keys = {}, {}
  for _, c in ipairs(el.citations) do
    local kind = xref_kind(c.id)
    if kind then
      table.insert(refs, string.format(XREF[kind][1], c.id))
    else
      table.insert(keys, c.id)
    end
  end
  local out = {}
  if #refs > 0 then
    table.insert(out, raw(table.concat(refs, ', ')))
  end
  if #keys > 0 then
    if #out > 0 then
      table.insert(out, pandoc.Space())
    end
    table.insert(out, raw('\\cite{' .. table.concat(keys, ',') .. '}'))
  end
  return out
end

-- $$ ... $$ {#eq:label}  (같은 문단 안에서 수식 바로 뒤에 붙은 속성)
function Para(el)
  local c = el.content
  if #c >= 1 and c[1].t == 'Math' and c[1].mathtype == 'DisplayMath' then
    local label = nil
    local rest = {}
    for i = 2, #c do
      local s = c[i]
      if s.t == 'Str' and s.text:match('^{#eq:[^}]+}$') then
        label = s.text:match('^{#(eq:[^}]+)}$')
      elseif s.t ~= 'Space' and s.t ~= 'SoftBreak' then
        table.insert(rest, s)
      end
    end
    if label and #rest == 0 then
      return pandoc.RawBlock(
        'latex',
        '\\begin{equation}\n' .. c[1].text .. '\n\\label{' .. label .. '}\n\\end{equation}'
      )
    end
  end
  return nil
end

local function blocks_to_latex(blocks)
  local doc = pandoc.Pandoc(blocks)
  local s = pandoc.write(doc, 'latex')
  s = s:gsub('%s+$', '')
  return s
end

local function inlines_to_latex(inlines)
  return blocks_to_latex({ pandoc.Plain(inlines) })
end

local ALIGN = {
  AlignLeft = 'l',
  AlignRight = 'r',
  AlignCenter = 'c',
  AlignDefault = 'l',
}

local function render_row(row, ncols)
  local cells = {}
  for _, cell in ipairs(row.cells) do
    local body = blocks_to_latex(cell.contents):gsub('\n\n', ' \\newline ')
    local span = cell.col_span or 1
    if span > 1 then
      body = string.format('\\multicolumn{%d}{c}{%s}', span, body)
    end
    if (cell.row_span or 1) > 1 then
      body = string.format('\\multirow{%d}{*}{%s}', cell.row_span, body)
    end
    table.insert(cells, body)
  end
  return table.concat(cells, ' & ') .. ' \\\\'
end

-- 오래된 pandoc(3.8 이전)은 표 캡션 끝의 {#tbl:x .wide} 를 속성으로 읽지 않고
-- 글자로 남긴다. 캡션 끝에서 직접 떼어 내 표 속성으로 옮긴다.
local function take_caption_attr(tbl)
  local long = tbl.caption and tbl.caption.long
  if not long or #long == 0 then
    return
  end
  local last = long[#long]
  if not last.content then
    return
  end
  local inl = last.content
  local start = nil
  for i = #inl, 1, -1 do
    if inl[i].t == 'Str' and inl[i].text:match('^{#') then
      start = i
      break
    end
  end
  if not start then
    return
  end
  local parts = {}
  for i = start, #inl do
    table.insert(parts, pandoc.utils.stringify(inl[i]))
  end
  local attr = table.concat(parts, ' '):match('^{(.-)}%s*$')
  if not attr then
    return
  end
  local id = attr:match('#([%w:_%-%.]+)')
  local classes = {}
  for cls in attr:gmatch('%.([%w_%-]+)') do
    table.insert(classes, cls)
  end
  for i = #inl, start, -1 do
    inl:remove(i)
  end
  while #inl > 0 and (inl[#inl].t == 'Space' or inl[#inl].t == 'SoftBreak') do
    inl:remove(#inl)
  end
  if id and tbl.attr.identifier == '' then
    tbl.attr.identifier = id
  end
  for _, cls in ipairs(classes) do
    tbl.attr.classes:insert(cls)
  end
end

function Table(tbl)
  take_caption_attr(tbl)
  local ncols = #tbl.colspecs
  local spec = {}
  for _, cs in ipairs(tbl.colspecs) do
    table.insert(spec, ALIGN[cs[1]] or 'l')
  end
  local lines = {}
  local wide = tbl.attr and tbl.attr.classes:includes('wide')
  local env = wide and 'table*' or 'table'
  table.insert(lines, '\\begin{' .. env .. '}[t]')
  table.insert(lines, '\\centering')
  local cap = tbl.caption and tbl.caption.long or {}
  if #cap > 0 then
    table.insert(lines, '\\caption{' .. blocks_to_latex(cap) .. '}')
  end
  if tbl.attr and tbl.attr.identifier ~= '' then
    table.insert(lines, '\\label{' .. tbl.attr.identifier .. '}')
  end
  table.insert(lines, '\\begin{tabular}{' .. table.concat(spec) .. '}')
  table.insert(lines, '\\toprule')
  for _, row in ipairs(tbl.head.rows) do
    table.insert(lines, render_row(row, ncols))
  end
  if #tbl.head.rows > 0 then
    table.insert(lines, '\\midrule')
  end
  for _, body in ipairs(tbl.bodies) do
    for _, row in ipairs(body.head) do
      table.insert(lines, render_row(row, ncols))
    end
    for _, row in ipairs(body.body) do
      table.insert(lines, render_row(row, ncols))
    end
  end
  for _, row in ipairs(tbl.foot.rows) do
    table.insert(lines, render_row(row, ncols))
  end
  table.insert(lines, '\\bottomrule')
  table.insert(lines, '\\end{tabular}')
  table.insert(lines, '\\end{' .. env .. '}')
  return pandoc.RawBlock('latex', table.concat(lines, '\n'))
end

function Figure(fig)
  local latex = blocks_to_latex({ fig })
  -- graphicx 의 alt 키는 오래된 TeX Live 에서 오류가 나므로 뺀다
  latex = latex:gsub(',%s*alt=%b{}', '')
  -- 기본 배치는 상단. ! 를 붙이면 첫 페이지 \suppressfloats 가 무시되므로 쓰지 않는다
  latex = latex:gsub('\\begin{figure}', '\\begin{figure}[t]', 1)
  if fig.attr.classes:includes('wide') then
    latex = latex:gsub('\\begin{figure}', '\\begin{figure*}', 1)
    latex = latex:gsub('\\end{figure}', '\\end{figure*}', 1)
  end
  return pandoc.RawBlock('latex', latex)
end

function Meta(meta)
  if meta.bibliography then
    local files = meta.bibliography
    if files.t ~= 'MetaList' and type(files) ~= 'table' or files.t == 'MetaInlines' then
      files = { files }
    end
    local out = {}
    for _, f in ipairs(files) do
      local name = pandoc.utils.stringify(f):gsub('%.bib$', '')
      table.insert(out, pandoc.MetaString(name))
    end
    meta.bibfiles = pandoc.MetaList(out)
  end
  return meta
end

-- Meta 는 다른 요소보다 나중에 처리해도 무방하지만, Table/Figure 가
-- 중첩 Cite 를 먼저 변환하도록 순서를 지정한다.
return {
  { Cite = Cite, Para = Para },
  { Table = Table, Figure = Figure },
  { Meta = Meta },
}
