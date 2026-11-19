import { expect } from 'chai'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { editorBridge } from '../../frontend/js/util/editor-bridge'

function createView(doc: string, docName = 'main.md') {
  const view = new EditorView({
    state: EditorState.create({ doc }),
    parent: document.createElement('div'),
  })
  editorBridge.setView(view, docName)
  return view
}

describe('editorBridge', function () {
  let view: EditorView

  afterEach(function () {
    editorBridge.clearView(view)
    view.destroy()
  })

  it('reports the format from the document name', function () {
    view = createView('x', 'main.md')
    expect(editorBridge.getFormat()).to.equal('markdown')
    editorBridge.setView(view, 'main.tex')
    expect(editorBridge.getFormat()).to.equal('latex')
  })

  it('replaces the original range when it is unchanged', function () {
    view = createView('one two three')
    const ok = editorBridge.replaceRange(4, 7, 'two', 'TWO')
    expect(ok).to.equal(true)
    expect(view.state.doc.toString()).to.equal('one TWO three')
  })

  it('finds the passage again if the text moved', function () {
    view = createView('one two three')
    view.dispatch({ changes: { from: 0, insert: 'zero ' } })
    const ok = editorBridge.replaceRange(4, 7, 'two', 'TWO')
    expect(ok).to.equal(true)
    expect(view.state.doc.toString()).to.equal('zero one TWO three')
  })

  it('refuses when the passage is gone or ambiguous', function () {
    view = createView('two and two')
    view.dispatch({ changes: { from: 0, insert: '!' } })
    expect(editorBridge.replaceRange(0, 3, 'two', 'X')).to.equal(false)
    expect(editorBridge.replaceRange(0, 3, 'missing', 'X')).to.equal(false)
    expect(view.state.doc.toString()).to.equal('!two and two')
  })

  it('returns the current selection', function () {
    view = createView('hello world')
    expect(editorBridge.getSelection()).to.equal(null)
    view.dispatch({ selection: { anchor: 6, head: 11 } })
    expect(editorBridge.getSelection()).to.deep.equal({
      from: 6,
      to: 11,
      text: 'world',
    })
  })
})
