import type { TranslationTreeEntry } from '../../../src/panel/types'
import { expect, it, vi } from 'vitest'
import { useTranslationTree } from '../../../src/panel/composables/tree'

const childrenByParent: Record<string, TranslationTreeEntry[]> = {}
const get = vi.fn(async (_route: string, { parent }: { parent: string }) => ({
  children: childrenByParent[parent]!.map((child) => ({ ...child })),
}))

vi.mock('kirbyuse', () => ({
  usePanel: () => ({ api: { get }, notification: { error: vi.fn() }, t: (key: string) => key }),
}))

function entry(id: string, hasChildren = false): TranslationTreeEntry {
  return {
    id,
    label: id,
    icon: null,
    link: `/pages/${id}`,
    hasChildren,
    incompleteDescendantCount: 0,
    missingLanguages: [],
    isOpen: false,
    isLoading: false,
    children: null,
  }
}

it('refreshTree opens the entries again that were open, with their children loaded anew', async () => {
  childrenByParent.blog = [entry('blog/notes', true)]
  childrenByParent['blog/notes'] = [entry('blog/notes/first')]
  childrenByParent.team = [entry('team/ada')]
  const { tree, setTree, refreshTree, toggle } = useTranslationTree()

  setTree([entry('blog', true), entry('team', true)])
  await toggle(tree[0]!)
  await toggle(tree[0]!.children![0]!)

  childrenByParent['blog/notes'] = [entry('blog/notes/second')]
  await refreshTree([entry('blog', true), entry('team', true)])

  expect(tree.map(({ id, isOpen }) => [id, isOpen])).toEqual([
    ['blog', true],
    ['team', false],
  ])
  expect(tree[0]!.children![0]!.isOpen).toBe(true)
  expect(tree[0]!.children![0]!.children!.map(({ id }) => id)).toEqual(['blog/notes/second'])
})
