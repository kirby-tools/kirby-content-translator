import type { PanelLanguageInfo } from 'kirby-types'
import type { useContentTranslator } from './translation'
import { useContent, usePanel } from 'kirbyuse'
import { createBatchTranslationHelp } from '../utils/dialog-fields'
import { useTranslationDialogs } from './dialogs'

export function useTranslationHandlers({
  importModelContent,
  translateModelContent,
  batchTranslateModelContent,
  getCascadeHelp,
}: ReturnType<typeof useContentTranslator>) {
  const panel = usePanel()
  const { modelPath } = useContent()
  const { openTranslationDialog, openBatchTranslationDialog, showCopilotLicenseToastOnce } =
    useTranslationDialogs()

  const defaultLanguage = panel.languages.find((language) => language.default)!

  async function handleImport(sourceLanguage?: PanelLanguageInfo) {
    const path = modelPath.value!
    // Kirby switches the language by mutating `panel.language` in place, never
    // its `panel.languages` entry.
    const targetLanguage = panel.languages.find(
      (language) => language.code === panel.language.code,
    )!
    await importModelContent(path, targetLanguage, sourceLanguage)
  }

  async function handleTranslate(sourceLanguage?: PanelLanguageInfo) {
    const path = modelPath.value!
    // Kirby switches the language by mutating `panel.language` in place, never
    // its `panel.languages` entry.
    const targetLanguage = panel.languages.find(
      (language) => language.code === panel.language.code,
    )!
    // A translation into the default language has no cascade.
    const result = await openTranslationDialog(
      targetLanguage.default ? undefined : await getCascadeHelp(path),
    )
    if (result) {
      await translateModelContent(path, targetLanguage, result.strategyName, sourceLanguage)
      if (result.strategyName === 'ai') {
        showCopilotLicenseToastOnce()
      }
    }
  }

  async function handleBatchTranslate() {
    const path = modelPath.value!
    const result = await openBatchTranslationDialog(
      createBatchTranslationHelp({
        defaultLanguage,
        cascadeHelp: await getCascadeHelp(path),
        t: panel.t,
      }),
    )
    if (result) {
      await batchTranslateModelContent(path, result.languages, result.strategyName)
      if (result.strategyName === 'ai') {
        showCopilotLicenseToastOnce()
      }
    }
  }

  return { handleImport, handleTranslate, handleBatchTranslate }
}
