/**
 * Lays what DocuSign holds for a draft over pictures of the blank forms, so the agent can read it filled in.
 * DocuSign itself leaves the values off its pages until a draft is sent.
 */
import type { Draft, Tab } from './docusign.ts'

/** Pictures of one blank form, matched by the document name in DocuSign, which carries the form's revision date. */
export interface BlankForm { title: string; images: string[] }
/** Places are in points from the top left of a 612 by 792 page. */
export interface Mark { kind: 'value' | 'blank' | 'todo' | 'maybe'; x: number; y: number; w: number; h: number; size: number; bold: boolean; text: string; label: string }
export interface PreviewForm { title: string; /** Why the pages cannot be shown. */ problem?: string; pages: { image: string; marks: Mark[] }[] }

const TODO = [['signHereTabs', 'Sign', 95, 33], ['initialHereTabs', 'Initial', 40, 37], ['dateSignedTabs', 'Date', 48, 12], ['fullNameTabs', 'Name', 80, 12]] as const

function marks(draft: Draft, documentId: string): (Mark & { page: number })[] {
  return draft.recipients.flatMap(r => {
    const at = (t: Tab) => ({ page: Number(t.pageNumber), x: Number(t.xPosition), y: Number(t.yPosition), size: Number(/\d+/.exec(t.fontSize ?? '')?.[0] ?? 9), bold: t.bold === 'true' })
    const mine = (list?: Tab[]) => (list ?? []).filter(t => t.documentId === documentId)
    return [
      ...mine(r.tabs?.textTabs).map(t => ({ ...at(t), kind: t.value?.trim() ? 'value' as const : 'blank' as const, w: Number(t.width) || 60, h: Number(t.height) || 12, text: t.value?.trim() ?? '', label: t.tabLabel })),
      // DocuSign places a tick box up and to the left of the square printed on the form.
      ...mine(r.tabs?.checkboxTabs).filter(t => t.selected === 'true').map(t => ({ ...at(t), x: Number(t.xPosition) + 6, y: Number(t.yPosition) + 1, kind: 'value' as const, w: 10, h: 12, text: 'X', label: t.tabLabel })),
      ...TODO.flatMap(([kind, text, w, h]) => mine(r.tabs?.[kind]).map(t => {
        const scale = Number(t.scaleValue) || 1, optional = t.optional === 'true'
        return { ...at(t), kind: optional ? 'maybe' as const : 'todo' as const, w: w * scale, h: h * scale, size: 6, text, label: `${text}: ${r.name}${optional ? ', only if it applies' : ''}` }
      })),
    ]
  })
}

export function previewForms(draft: Draft, blanks: Record<string, BlankForm>): PreviewForm[] {
  return [...draft.documents].sort((a, b) => Number(a.order) - Number(b.order)).map(d => {
    const blank = Object.hasOwn(blanks, d.name) ? blanks[d.name] : undefined, all = marks(draft, d.documentId)
    const title = blank?.title ?? d.name.replace(/\.pdf$/i, '')
    // Values are never drawn on a different version of a form, or left out without saying so.
    if (!blank || (d.pages && d.pages.length !== blank.images.length)) return { title, problem: 'This form has changed since its picture was saved, so check it in DocuSign.', pages: [] }
    if (all.some(m => !(m.page >= 1 && m.page <= blank.images.length) || !Number.isFinite(m.x + m.y))) return { title, problem: 'Some of this form cannot be shown here, so check it in DocuSign.', pages: [] }
    return { title, pages: blank.images.map((image, i) => ({ image, marks: all.filter(m => m.page === i + 1).map(({ page, ...m }) => m) })) }
  })
}
