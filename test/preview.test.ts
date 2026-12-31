import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewForms, type BlankForm } from '../src/preview.ts'
import type { Draft } from '../src/docusign.ts'

const at = { documentId: '1', pageNumber: '2', xPosition: '50', yPosition: '60', width: '80', height: '12', fontSize: 'size9' }
const draft = (): Draft => ({
  documents: [{ documentId: '2', name: 'B.pdf', order: '2' }, { documentId: '1', name: 'A - 6_26.pdf', order: '1', pages: [{}, {}] }],
  recipients: [{ recipientId: '1', roleName: 'Seller 1', name: 'Pat Sample', email: 'pat@example.com', routingOrder: '1', tabs: {
    textTabs: [{ ...at, tabId: 'a', tabLabel: 'List Price', value: '389,900' }, { ...at, tabId: 'b', tabLabel: 'Tax Map', value: '' }],
    signHereTabs: [{ ...at, tabId: 'c', tabLabel: 'Sig', scaleValue: '0.5' }], dateSignedTabs: [{ ...at, tabId: 'd', tabLabel: 'Date', documentId: '2', pageNumber: '1' }],
  } }],
})
const blanks: Record<string, BlankForm> = { 'A - 6_26.pdf': { title: 'Form A', images: ['a1', 'a2'] }, 'B.pdf': { title: 'Form B', images: ['b1'] } }

test('every value, empty blank and signing spot lands on its own form and page', () => {
  const [a, b] = previewForms(draft(), blanks)
  assert.deepEqual([a!.title, a!.pages.length, a!.pages[0]!.marks.length], ['Form A', 2, 0])
  assert.deepEqual(a!.pages[1]!.marks.map(m => [m.kind, m.text, m.x, m.y]), [['value', '389,900', 50, 60], ['blank', '', 50, 60], ['todo', 'Sign', 50, 60]])
  assert.equal(b!.pages[0]!.marks[0]!.label, 'Date: Pat Sample')
})

test('a box the client may skip is marked apart from one they must complete', () => {
  const d = draft(); d.recipients[0]!.tabs!.signHereTabs![0]!.optional = 'true'
  assert.equal(previewForms(d, blanks)[0]!.pages[1]!.marks[2]!.kind, 'maybe')
})

test('a changed form is never shown with values on the wrong version', () => {
  const renamed = draft(); renamed.documents[1]!.name = 'A - 1_27.pdf'
  const longer = draft(); longer.documents[1]!.pages!.push({})
  const moved = draft(); moved.recipients[0]!.tabs!.textTabs![0]!.pageNumber = '3'
  for (const d of [renamed, longer, moved]) {
    const [a, b] = previewForms(d, blanks)
    assert.match(a!.problem!, /check it in DocuSign/)
    assert.equal(a!.pages.length, 0)
    assert.equal(b!.problem, undefined)
  }
})
