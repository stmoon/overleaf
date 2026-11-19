import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseUnifiedDiff, unquoteCPath, parseDiffGitPaths } from '../lib/diff-parser.js'

const SAMPLE = `diff --git a/main.md b/main.md
index 1111111..2222222 100644
--- a/main.md
+++ b/main.md
@@ -1,3 +1,4 @@ title
 line one
-line two
+line 2
+--- not a header
 line three
@@ -10 +11 @@
-old
\\ No newline at end of file
+new
diff --git a/그림/도표.png b/그림/도표.png
new file mode 100644
index 0000000..3333333
Binary files /dev/null and b/그림/도표.png differ
diff --git a/논문 초안.md b/논문 초안.md
deleted file mode 100644
index 4444444..0000000
--- a/논문 초안.md
+++ /dev/null
@@ -1 +0,0 @@
-안녕
diff --git "a/q\\"uote.md" "b/q\\"uote.md"
new file mode 100644
index 0000000..5555555
--- /dev/null
+++ "b/q\\"uote.md"
@@ -0,0 +1 @@
+x
`

test('parses text, binary, Korean and quoted paths', () => {
  const files = parseUnifiedDiff(SAMPLE)
  assert.equal(files.length, 4)

  const [md, png, del, q] = files
  assert.equal(md.path, 'main.md')
  assert.equal(md.status, 'M')
  assert.equal(md.binary, false)
  assert.equal(md.hunks.length, 2)
  assert.equal(md.hunks[0].header, '@@ -1,3 +1,4 @@ title')
  assert.deepEqual(
    md.hunks[0].lines.map(l => [l.type, l.text, l.oldNo, l.newNo]),
    [
      ['ctx', 'line one', 1, 1],
      ['del', 'line two', 2, null],
      ['add', 'line 2', null, 2],
      ['add', '--- not a header', null, 3],
      ['ctx', 'line three', 3, 4],
    ]
  )
  assert.deepEqual(md.hunks[1].lines.map(l => [l.type, l.text, l.oldNo, l.newNo]), [
    ['del', 'old', 10, null],
    ['add', 'new', null, 11],
  ])

  assert.equal(png.path, '그림/도표.png')
  assert.equal(png.status, 'A')
  assert.equal(png.binary, true)
  assert.deepEqual(png.hunks, [])

  assert.equal(del.path, '논문 초안.md')
  assert.equal(del.status, 'D')
  assert.deepEqual(del.hunks[0].lines, [{ type: 'del', text: '안녕', oldNo: 1, newNo: null }])

  assert.equal(q.path, 'q"uote.md')
  assert.equal(q.status, 'A')
})

test('unquoteCPath decodes octal UTF-8 escapes', () => {
  // "\353\205\274" is UTF-8 for 논
  assert.equal(unquoteCPath('"a/\\353\\205\\274.md"'), 'a/논.md')
  assert.equal(unquoteCPath('plain'), 'plain')
})

test('parseDiffGitPaths handles spaces containing " b/"', () => {
  assert.deepEqual(parseDiffGitPaths('a/x b/y.md b/x b/y.md'), ['x b/y.md', 'x b/y.md'])
})

test('empty diff', () => {
  assert.deepEqual(parseUnifiedDiff(''), [])
})
