import type { ModelResponse, PluginContextResponse, VariableOptions } from '../types'
import type { TranslatorAction } from '../utils/actions'
import { useContent, usePanel } from 'kirbyuse'
import { computed, ref } from 'vue'
import { MODEL_API_ROUTE } from '../constants'
import { resolveTranslatorActions } from '../utils/actions'
import { resolveStrategyReadiness } from '../utils/strategy'
import { resolveVariableOptions } from '../utils/translator-config'
import { useTranslationHandlers } from './handlers'
import { useModel } from './model'
import { useContentTranslator, useTranslationState } from './translation'
import { useVariableTranslation } from './variables'

/** Offers the actions for a model view, empty until `initialize()` resolves. */
export function useContentTranslatorActions() {
  const panel = usePanel()
  const { modelPath } = useContent()
  const { getModelData } = useModel()
  const { isTranslating } = useTranslationState()
  const translator = useContentTranslator()
  const {
    options,
    fields,
    hasAnyStrategy,
    missingStrategyMessage,
    isContentEditable,
    initializeConfig,
  } = translator

  const isInitialized = ref(false)

  const { handleImport, handleTranslate, handleBatchTranslate } = useTranslationHandlers(translator)

  const actionOptions = computed(() => {
    const defaultLanguage = panel.languages.find((language) => language.default)

    return {
      languageCodes: panel.languages.map((language) => language.code),
      viewLanguageCode: panel.language.code ?? '',
      defaultLanguageCode: defaultLanguage?.code ?? '',
      isImportEnabled: options.value?.import === true,
      importFrom: options.value?.importFrom ?? undefined,
      isBatchTranslationEnabled: options.value?.batch === true,
      hasAnyStrategy: hasAnyStrategy.value,
      isDisabled: isTranslating.value || !isContentEditable.value,
      t: panel.t,
    }
  })

  const resolution = computed(() =>
    isInitialized.value && panel.multilang
      ? resolveTranslatorActions(actionOptions.value)
      : undefined,
  )
  const actions = computed(() => resolution.value?.groups ?? [])
  const hasDefaultLanguageInfo = computed(() => resolution.value?.hasDefaultLanguageInfo ?? false)

  // The options come from the model's blueprint rather than from the props of
  // the button or field that is mounted, so every run reads the same ones.
  async function initialize(context: PluginContextResponse) {
    const { id } = await getModelData(modelPath.value!)
    const model = await panel.api.get<ModelResponse>(
      MODEL_API_ROUTE,
      { id: id ?? 'site' },
      { silent: true },
    )

    fields.value = model.fields
    await initializeConfig(context, model.options)
    isInitialized.value = true
  }

  function run(action: TranslatorAction) {
    const sourceLanguage = panel.languages.find(
      (language) => language.code === action.sourceLanguageCode,
    )

    if (action.type === 'import') return handleImport(sourceLanguage)
    if (action.type === 'translate') return handleTranslate(sourceLanguage)
    return handleBatchTranslate()
  }

  return {
    initialize,
    isInitialized,
    actions,
    hasDefaultLanguageInfo,
    hasAnyStrategy,
    missingStrategyMessage,
    run,
  }
}

/** Offers the variable translations for a language view, empty until `initialize()` resolves. */
export function useVariableActions(options: VariableOptions) {
  const panel = usePanel()
  const { isTranslating } = useTranslationState()
  const { translateLanguageVariables, batchTranslateLanguageVariables } =
    useVariableTranslation(options)

  const isBatchTranslationEnabled = ref(false)
  const hasAnyStrategy = ref(false)
  const missingStrategyMessage = ref<string>()
  const isInitialized = ref(false)

  // The language the view shows; `panel.language` is the content language of
  // the header's switch.
  const viewLanguage = computed(() =>
    panel.languages.find((language) => language.code === panel.view.props.id)!,
  )

  const actions = computed(() => {
    if (!isInitialized.value) return []

    const defaultLanguage = panel.languages.find((language) => language.default)!

    return resolveTranslatorActions({
      languageCodes: panel.languages.map((language) => language.code),
      viewLanguageCode: viewLanguage.value.code,
      defaultLanguageCode: defaultLanguage.code,
      isImportEnabled: false,
      isBatchTranslationEnabled: isBatchTranslationEnabled.value,
      hasAnyStrategy: hasAnyStrategy.value,
      isDisabled: isTranslating.value || !panel.permissions.languages.update,
      t: panel.t,
    }).groups
  })

  async function initialize(context: PluginContextResponse) {
    isBatchTranslationEnabled.value = resolveVariableOptions(
      context,
      options,
    ).isBatchTranslationEnabled
    const strategyReadiness = await resolveStrategyReadiness(context.config)
    hasAnyStrategy.value = strategyReadiness.hasAnyStrategy
    missingStrategyMessage.value = strategyReadiness.missingStrategyMessage
    isInitialized.value = true
  }

  function run(action: TranslatorAction) {
    if (action.type === 'batch') return batchTranslateLanguageVariables()
    return translateLanguageVariables(viewLanguage.value)
  }

  return {
    initialize,
    actions,
    missingStrategyMessage,
    run,
  }
}
