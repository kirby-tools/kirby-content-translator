import type { TranslationTreeEntry } from '../types'
import { usePanel } from 'kirbyuse'
import { reactive } from 'vue'
import { COVERAGE_API_ROUTE } from '../constants'

export function useTranslationTree() {
  const panel = usePanel()

  const tree = reactive<TranslationTreeEntry[]>([])

  function setTree(items: TranslationTreeEntry[]) {
    tree.length = 0
    tree.push(...items.map(initEntry))
  }

  async function toggle(item: TranslationTreeEntry) {
    if (!item.hasChildren) return

    if (item.isOpen) {
      item.isOpen = false
      return
    }

    if (!item.children) {
      item.isLoading = true

      try {
        const response = await panel.api.get(COVERAGE_API_ROUTE, {
          parent: item.id,
        })
        item.children = response.children.map(initEntry)
      } catch {
        panel.notification.error(panel.t('johannschopplich.content-translator.coverage.loadError'))
        return
      } finally {
        item.isLoading = false
      }
    }

    item.isOpen = true
  }

  async function refreshTree(items: TranslationTreeEntry[]) {
    const openIds = new Set<string>()
    collectOpenIds(tree, openIds)
    setTree(items)
    await reopen(tree, openIds)
  }

  async function reopen(entries: TranslationTreeEntry[], openIds: Set<string>) {
    for (const entry of entries) {
      if (!openIds.has(entry.id)) continue
      await toggle(entry)
      if (entry.children) await reopen(entry.children, openIds)
    }
  }

  return {
    tree,
    setTree,
    refreshTree,
    toggle,
  }
}

function collectOpenIds(entries: TranslationTreeEntry[], openIds: Set<string>) {
  for (const entry of entries) {
    if (!entry.isOpen) continue
    openIds.add(entry.id)
    if (entry.children) collectOpenIds(entry.children, openIds)
  }
}

function initEntry(entry: TranslationTreeEntry): TranslationTreeEntry {
  entry.isOpen = false
  entry.isLoading = false
  entry.children = entry.children ?? null
  return entry
}
