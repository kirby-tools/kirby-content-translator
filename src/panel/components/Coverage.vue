<script setup lang="ts">
import type { TranslationLanguageCoverage, TranslationTreeEntry } from '../types'
import { usePanel } from 'kirbyuse'
import { onMounted, ref } from 'vue'
import { useTranslationDialogs } from '../composables/dialogs'
import { usePluginContext } from '../composables/plugin'
import { useContentTranslator, useTranslationState } from '../composables/translation'
import { useTranslationTree } from '../composables/tree'
import { COVERAGE_API_ROUTE } from '../constants'
import { createCoverageLabels } from '../utils/coverage-labels'
import CoverageBody from './Ui/CoverageBody.vue'

const panel = usePanel()
const { isTranslating } = useTranslationState()
const translator = useContentTranslator()
const { defaultLanguage, openBatchTranslationDialog, showCopilotLicenseToastOnce } =
  useTranslationDialogs()

const languages = ref<TranslationLanguageCoverage[]>([])
const isTranslationAvailable = ref(false)
const { tree, setTree, refreshTree, toggle } = useTranslationTree()

const labels = createCoverageLabels(panel.t)

onMounted(async () => {
  try {
    setTree(await loadCoverage())
  } catch {
    // Kirby answers 404 when the `coverage` option is off.
    return
  }

  try {
    // The global configuration, the same the coverage counts with.
    await translator.initializeConfig(await usePluginContext())
    isTranslationAvailable.value =
      translator.hasAnyStrategy.value && translator.isBatchTranslationEnabled.value === true
  } catch (error) {
    console.error('Failed to initialize the translation from the coverage dashboard:', error)
  }
})

async function loadCoverage() {
  const response = await panel.api.get(COVERAGE_API_ROUTE)
  languages.value = response.languages
  return response.tree as TranslationTreeEntry[]
}

async function refreshCoverage() {
  try {
    await refreshTree(await loadCoverage())
  } catch {
    panel.notification.error(panel.t('johannschopplich.content-translator.coverage.loadError'))
  }
}

async function translate(items: TranslationTreeEntry[]) {
  const missingLanguages = panel.languages.filter((language) =>
    items.some((item) => item.missingLanguages.some((missing) => missing.code === language.code)),
  )

  const result = await openBatchTranslationDialog(
    panel.t('johannschopplich.content-translator.dialog.coverageHelp', {
      language: defaultLanguage.name,
    }),
    missingLanguages,
  )
  if (!result) return

  translator.strategyName.value = result.strategyName
  await translator.batchTranslateFromCoverage(
    items.map((item) => item.id),
    result.languages,
    refreshCoverage,
  )
  if (result.strategyName === 'ai') {
    showCopilotLicenseToastOnce()
  }
}
</script>

<template>
  <CoverageBody
    v-if="languages.length > 0"
    class="kct-mt-[var(--columns-block-gap)]"
    :languages="languages"
    :tree="tree"
    :labels="labels"
    :is-translation-available="isTranslationAvailable"
    :is-translating="isTranslating"
    @toggle="toggle"
    @navigate="panel.view.open($event)"
    @translate="translate"
  />
</template>
