import type { KirbyFieldProps, PanelLanguageInfo } from 'kirby-types'
import type { BatchModel, HeldBackOutcome, ModelBatchOutcome } from '../translation/batch'
import type { BatchCandidate } from '../translation/batch-plan'
import type { KirbyTagRules, TranslationStrategy } from '../translation/types'
import type {
  BatchCandidateResponse,
  BatchStatusResponse,
  BatchWriteResponse,
  CoverageMissingFieldsResponse,
  PluginConfig,
  PluginContextResponse,
  StrategyName,
  TranslatorOptions,
} from '../types'
import { createGlobalState, useContent, usePanel } from 'kirbyuse'
import pAll from 'p-all'
import { computed, ref } from 'vue'
import {
  BATCH_STATUS_API_ROUTE,
  BATCH_WRITE_API_ROUTE,
  CASCADE_API_ROUTE,
  COVERAGE_MISSING_FIELDS_API_ROUTE,
  DEFAULT_BATCH_TRANSLATION_CONCURRENCY,
} from '../constants'
import { translateContent, translateTitle } from '../translation'
import { runBatchTranslation } from '../translation/batch'
import { holdBackSavedModel, planBatchRun } from '../translation/batch-plan'
import { planImport, planSingleTranslation } from '../translation/plan'
import { fieldLabel, shouldReportBatchOutcome } from '../translation/report'
import { mergeTranslationResults, reportRejections } from '../translation/result'
import { filterEligibleContent, isEligibleField } from '../utils/filter'
import { translatePlural } from '../utils/i18n'
import { isFileModelPath, isSiteModelPath, isUserModelPath } from '../utils/model-path'
import { createStrategy, resolveStrategyReadiness } from '../utils/strategy'
import { resolveKirbyTagRules, resolveTranslatorConfig } from '../utils/translator-config'
import { useModel } from './model'
import { useTranslationNotifications } from './notifications'

export const useTranslationState = createGlobalState(() => {
  const isTranslating = ref(false)

  return {
    isTranslating,
  }
})

export function useContentTranslator() {
  const panel = usePanel()
  const defaultLanguage = panel.languages.find((language) => language.default)!
  const {
    currentContent,
    isEditable: isContentEditable,
    modelPath,
    update: updateContent,
  } = useContent()
  const { getModelData } = useModel()
  const { isTranslating } = useTranslationState()
  const {
    notifyProgress,
    notifyViewChanged,
    notifyTranslationResult,
    notifyBatchTranslationResult,
    openBatchReport,
  } = useTranslationNotifications()

  // #region Configuration state
  const isImportEnabled = ref<boolean>()
  const importFrom = ref<string>()
  const isBatchTranslationEnabled = ref<boolean>()
  const isTitleTranslationEnabled = ref<boolean>()
  const isSlugTranslationEnabled = ref<boolean>()
  const fieldTypes = ref<string[]>([])
  const includeFields = ref<string[]>([])
  const excludeFields = ref<string[]>([])
  const kirbyTags = ref<KirbyTagRules>({ types: [], attributes: {} })
  const strategyName = ref<StrategyName>('deepl')
  const systemPrompt = ref<string>()
  const hasCascade = ref(false)
  // #endregion

  // #region Runtime state
  const fields = ref<Record<string, KirbyFieldProps>>()
  const config = ref<PluginConfig>()
  const batchConcurrency = computed(
    () => config.value?.batchConcurrency ?? DEFAULT_BATCH_TRANSLATION_CONCURRENCY,
  )
  const homePageId = ref<string>()
  const errorPageId = ref<string>()
  const hasAnyStrategy = ref(false)
  const missingStrategyMessage = ref<string>()

  // #endregion

  /**
   * Assigns the configuration synchronously. The returned promise settles once
   * the usable strategies are known – resolving them asks Kirby Copilot for its
   * configuration.
   */
  async function initializeConfig(context: PluginContextResponse, options: TranslatorOptions = {}) {
    const resolvedConfig = resolveTranslatorConfig(context.config, options)
    isImportEnabled.value = resolvedConfig.isImportEnabled
    importFrom.value = resolvedConfig.importFrom
    isBatchTranslationEnabled.value = resolvedConfig.isBatchTranslationEnabled
    isTitleTranslationEnabled.value = resolvedConfig.isTitleTranslationEnabled
    isSlugTranslationEnabled.value = resolvedConfig.isSlugTranslationEnabled
    fieldTypes.value = resolvedConfig.fieldTypes
    includeFields.value = resolvedConfig.includeFields
    excludeFields.value = resolvedConfig.excludeFields
    kirbyTags.value = resolveKirbyTagRules(context, resolvedConfig)
    systemPrompt.value = resolvedConfig.systemPrompt
    hasCascade.value = resolvedConfig.hasCascade

    config.value = context.config
    homePageId.value = context.homePageId
    errorPageId.value = context.errorPageId

    const strategyReadiness = await resolveStrategyReadiness(context.config)
    hasAnyStrategy.value = strategyReadiness.hasAnyStrategy
    missingStrategyMessage.value = strategyReadiness.missingStrategyMessage
  }

  async function hasResolvedBlueprint(path: string) {
    if (fields.value && Object.keys(fields.value).length > 0) return true

    // Kirby falls back to the `default` blueprint when the template's own is
    // missing. A blueprint of the template's own without fields is a title-only
    // model, whatever keys an earlier template left in its content.
    const { template, blueprint } = await panel.api.get<{
      template?: string | null
      blueprint: { name: string }
    }>(path, { select: 'template,blueprint' }, { silent: true })
    const isBlueprintMissing =
      Boolean(template) && template !== 'default' && blueprint.name.endsWith('/default')
    if (!isBlueprintMissing) return true

    console.error(
      `No blueprint fields could be resolved for "${path}". Check that the model's blueprint exists and that its filename matches the template exactly, including case.`,
    )
    panel.notification.error(panel.t('johannschopplich.content-translator.error.unresolvedFields'))

    return false
  }

  /**
   * Separates a configuration that rules out every field of the host from
   * content with nothing to translate.
   */
  function hasEligibleFields(modelFields = fields.value) {
    return Object.entries(modelFields ?? {}).some(([name, field]) =>
      isEligibleField(name, field, {
        fieldTypes: fieldTypes.value,
        includeFields: includeFields.value,
        excludeFields: excludeFields.value,
      }),
    )
  }

  function describeNothingToTranslate(modelFields = fields.value) {
    return hasEligibleFields(modelFields)
      ? panel.t('johannschopplich.content-translator.notification.nothingToTranslate')
      : panel.t('johannschopplich.content-translator.notification.noEligibleFields', {
          fieldTypes: fieldTypes.value.join(', '),
        })
  }

  function labelHostField(fieldKey: string | undefined) {
    return fieldLabel(fieldKey, { fields: fields.value, t: panel.t })
  }

  function labelModelField(fieldKey: string | undefined, outcome: ModelBatchOutcome) {
    return fieldLabel(fieldKey, { fields: outcome.model.fields, t: panel.t })
  }

  function notifyBatchProgress(current: number, total: number) {
    notifyProgress(
      panel.t('johannschopplich.content-translator.notification.batchTranslating', {
        current,
        total,
      }),
    )
  }

  /**
   * Imports the content of `sourceLanguage`, or of the default language, into
   * the form of the view at `path` in `targetLanguage`, both taken when the
   * editor starts the import. Its title and slug requests name
   * `targetLanguage`, since Kirby's API otherwise sends the language open then.
   */
  async function importModelContent(
    path: string,
    targetLanguage: PanelLanguageInfo,
    sourceLanguage?: PanelLanguageInfo,
  ) {
    if (!(await hasResolvedBlueprint(path))) return

    const { id, title, content } = await getModelData(path, sourceLanguage?.code)

    const eligibleContent = filterEligibleContent(content, {
      fields: fields.value!,
      fieldTypes: fieldTypes.value,
      includeFields: includeFields.value,
      excludeFields: excludeFields.value,
    })

    const plan = planImport({
      isHomePage: id === homePageId.value,
      isErrorPage: id === errorPageId.value,
      isFileModel: isFileModelPath(path),
      isSiteModel: isSiteModelPath(path),
      isUserModel: isUserModelPath(path),
      isTitleTranslationEnabled: isTitleTranslationEnabled.value === true,
      isSlugTranslationEnabled: isSlugTranslationEnabled.value === true,
      isCurrentLanguageDefault: targetLanguage.default === true,
    })

    // Checked before the first write, so an import that stops has written
    // nothing.
    if (!isViewOpen(path, targetLanguage.code)) {
      notifyViewChanged()
      return
    }

    const hasEligibleContent = Object.keys(eligibleContent).length > 0

    if (!hasEligibleContent && !plan.shouldPatchTitle && !plan.shouldPatchSlug) {
      panel.notification.open({
        message: panel.t('johannschopplich.content-translator.notification.nothingToImport'),
        icon: 'info',
        theme: 'info',
      })
      return
    }

    if (!(await updateContent(eligibleContent))) {
      panel.notification.close()
      return
    }

    if (plan.shouldPatchTitle) {
      await panel.api.patch(`${path}/title`, { title }, { language: targetLanguage.code })
    }
    if (plan.shouldPatchSlug) {
      // Kirby sanitizes the slug with the slug rules of the language the
      // request names.
      await panel.api.patch(`${path}/slug`, { slug: title }, { language: targetLanguage.code })
    }
    if (plan.shouldPatchTitle || plan.shouldPatchSlug) {
      await panel.view.reload()
    }

    panel.notification.success(panel.t('johannschopplich.content-translator.notification.imported'))
  }

  /**
   * Translates the form of the view at `path` into `targetLanguage`, both taken
   * when the editor starts the translation. Its title and slug requests name
   * `targetLanguage`, since Kirby's API otherwise sends the language open then.
   */
  async function translateModelContent(
    path: string,
    targetLanguage: PanelLanguageInfo,
    sourceLanguage?: PanelLanguageInfo,
  ) {
    if (panel.view.isLoading || isTranslating.value) return
    if (!(await hasResolvedBlueprint(path))) return

    if (!isViewOpen(path, targetLanguage.code)) {
      notifyViewChanged()
      return
    }

    // Kirby's preview view titles itself "… | Preview".
    const title: string | undefined = currentContent.value.title || undefined
    const id: string = panel.view.props.id
    panel.view.isLoading = true
    isTranslating.value = true

    notifyProgress(panel.t('johannschopplich.content-translator.notification.translating'))

    try {
      const contentCopy: Record<string, unknown> = JSON.parse(JSON.stringify(currentContent.value))

      const strategy = createStrategy(strategyName.value, systemPrompt.value)

      const contentResult = await translateContent(contentCopy, {
        strategy,
        sourceLanguage,
        targetLanguage,
        fieldTypes: fieldTypes.value,
        includeFields: includeFields.value,
        excludeFields: excludeFields.value,
        kirbyTags: kirbyTags.value,
        fields: fields.value!,
      })

      // Reported before the content is written, because everything from here
      // to the notification can throw and would take the rejections with it.
      reportRejections(contentResult, targetLanguage)

      // Checked before the first write, so a run that stops has written
      // nothing.
      if (!isViewOpen(path, targetLanguage.code)) {
        isTranslating.value = false
        panel.view.isLoading = false
        notifyViewChanged()
        return
      }

      // `false`: Kirby opened its lock dialog, or a newer save took over.
      if (!(await updateContent(contentCopy))) {
        isTranslating.value = false
        panel.view.isLoading = false
        panel.notification.close()
        return
      }

      const plan = planSingleTranslation({
        isHomePage: id === homePageId.value,
        isErrorPage: id === errorPageId.value,
        isFileModel: isFileModelPath(path),
        isSiteModel: isSiteModelPath(path),
        isUserModel: isUserModelPath(path),
        isTitleTranslationEnabled: isTitleTranslationEnabled.value === true,
        isSlugTranslationEnabled: isSlugTranslationEnabled.value === true,
        isTargetLanguageDefault: targetLanguage.default === true,
        hasTitle: Boolean(title),
      })

      const languageResults = [contentResult]

      if (plan.shouldRequestTitleTranslation) {
        const translatedTitle = await translateTitle(
          // Non-null: the plan requests a title translation only when the content has one.
          title!,
          { strategy, targetLanguage, sourceLanguage },
        )
        languageResults.push(translatedTitle.result)

        if (translatedTitle.text !== undefined && plan.shouldPatchTitle) {
          await panel.api.patch(
            `${path}/title`,
            { title: translatedTitle.text },
            { language: targetLanguage.code },
          )
        }

        if (translatedTitle.text !== undefined && plan.shouldPatchSlug) {
          // Kirby sanitizes the slug with the slug rules of the language the
          // request names.
          await panel.api.patch(
            `${path}/slug`,
            { slug: translatedTitle.text },
            { language: targetLanguage.code },
          )
        }
      }

      // A cascade that fails is reported only after the view reloaded: the
      // host's fields are in the form and its title is saved by now.
      let cascadeOutcomes: ModelBatchOutcome[] = []
      let cascadeError: unknown

      try {
        cascadeOutcomes = await translateCascade(path, targetLanguage, strategy)
      } catch (error) {
        cascadeError = error
      }

      isTranslating.value = false

      if (plan.shouldRequestTitleTranslation || cascadeOutcomes.length > 0) {
        // Reload will also end Panel loading state.
        await panel.view.reload()
      } else {
        panel.view.isLoading = false
      }

      if (cascadeError !== undefined) throw cascadeError

      const hostResult = mergeTranslationResults(languageResults)
      const translatedCascadePaths = cascadeOutcomes.flatMap((outcome) =>
        outcome.status === 'saved' && outcome.result.translatedCount > 0
          ? [outcome.model.path]
          : [],
      )

      const notifyHostResult = () => {
        if (translatedCascadePaths.length === 0) {
          notifyTranslationResult(hostResult, {
            successMessage: panel.t('johannschopplich.content-translator.notification.translated'),
            nothingToTranslateMessage: describeNothingToTranslate(),
            labelField: labelHostField,
          })
        } else if (hostResult.translatableCount === 0) {
          // A host without text of its own, such as a page that only holds
          // modules, would otherwise report that there was nothing to translate.
          panel.notification.success(
            panel.t('johannschopplich.content-translator.notification.translatedCascade', {
              models: describeCascadeModels(translatedCascadePaths),
            }),
          )
        } else {
          notifyTranslationResult(hostResult, {
            successMessage: panel.t(
              'johannschopplich.content-translator.notification.translatedWithCascade',
              { models: describeCascadeModels(translatedCascadePaths) },
            ),
            nothingToTranslateMessage: describeNothingToTranslate(),
            labelField: labelHostField,
          })
        }
      }

      // The notification speaks for the host only, whose fields it can name,
      // so every cascaded model that kept a source text is reported too.
      const hasCascadeReport = cascadeOutcomes.some(
        (outcome) =>
          shouldReportBatchOutcome(outcome) ||
          (outcome.status === 'saved' && outcome.result.rejections.length > 0),
      )

      if (!hasCascadeReport) {
        notifyHostResult()
        return
      }

      // Kirby closes every notification when a dialog opens, so the host's
      // result follows once the report is closed.
      openBatchReport(cascadeOutcomes, {
        labelOutcome: (outcome) => outcome.model.title,
        labelField: labelModelField,
        messageKey: 'johannschopplich.content-translator.batchReport.modelsMessage',
        onClose: notifyHostResult,
      })
    } catch (error) {
      isTranslating.value = false
      panel.view.isLoading = false
      console.error('Failed to translate content:', error)
      panel.notification.error((error as Error).message)
    }
  }

  /**
   * Translates the model at `path`, taken when the editor starts the
   * translation, into the selected languages and saves each translation.
   */
  async function batchTranslateModelContent(path: string, selectedLanguages: PanelLanguageInfo[]) {
    if (panel.view.isLoading || isTranslating.value) return
    if (!(await hasResolvedBlueprint(path))) return

    // The run names every language it reads or writes, so the language the view
    // is open in does not matter.
    if (modelPath.value !== path) {
      notifyViewChanged()
      return
    }

    // Files and users have no built-in title.
    const title: string | undefined = currentContent.value.title || panel.view.title

    await runBatch(
      async () => {
        const host = await loadBatchCandidate({
          path,
          title: title ?? path,
          fields: fields.value!,
          status: await fetchBatchStatus(path),
        })

        // Nothing is translated that could not be saved: Kirby refuses the write
        // without the update permission, and refuses every language while
        // another user edits one of them.
        if (!host.status.isUpdateAllowed) {
          panel.notification.error(
            panel.t('johannschopplich.content-translator.error.batchForbidden'),
          )
          return
        }

        if (host.status.lockedBy !== null) {
          panel.notification.info(
            panel.t('johannschopplich.content-translator.error.batchLocked', {
              user: host.status.lockedBy,
            }),
          )
          return
        }

        return {
          models: await planBatchModels(path, host, selectedLanguages),
          nothingToTranslateMessage: describeNothingToTranslate(host.fields),
        }
      },
      () => panel.view.reload(),
    )
  }

  /**
   * Translates the empty fields of the pages with `pageIds` into the selected
   * languages each of them misses, from their saved default language.
   */
  async function batchTranslateFromCoverage(
    pageIds: string[],
    selectedLanguages: PanelLanguageInfo[],
    refresh: () => unknown,
  ) {
    if (panel.view.isLoading || isTranslating.value) return

    await runBatch(async () => {
      const modelsByPage = await pAll(
        pageIds.map((pageId) => async () => {
          const page = await panel.api.get<CoverageMissingFieldsResponse>(
            COVERAGE_MISSING_FIELDS_API_ROUTE,
            { id: pageId },
            { silent: true },
          )

          return await planBatchModels(
            page.path,
            await loadBatchCandidate(page),
            selectedLanguages,
            // A held-back page goes into the report instead of stopping the run.
            holdBackSavedModel(page.status, defaultLanguage.code),
          )
        }),
        {
          concurrency: batchConcurrency.value,
        },
      )
      const models = modelsByPage.flat()

      return {
        models,
        // The tree can be older than the content, which another editor or run
        // may have filled since.
        nothingToTranslateMessage: models.some((model) => model.targets.length > 0)
          ? panel.t('johannschopplich.content-translator.notification.nothingToTranslate')
          : panel.t('johannschopplich.content-translator.coverage.nothingLeft'),
      }
    }, refresh)
  }

  /** `prepare` returns nothing once it has told the editor why the run stops. */
  async function runBatch(
    prepare: () => Promise<{ models: BatchModel[]; nothingToTranslateMessage: string } | undefined>,
    refresh: () => unknown,
  ) {
    panel.view.isLoading = true
    isTranslating.value = true

    try {
      const plan = await prepare()

      if (!plan) {
        isTranslating.value = false
        panel.view.isLoading = false
        return
      }

      const outcomes = await saveBatchModels(plan.models, {
        strategy: createStrategy(strategyName.value, systemPrompt.value),
        onProgress: notifyBatchProgress,
      })
      const hasSeveralModels = new Set(outcomes.map(({ model }) => model.path)).size > 1
      const labelOutcome = (outcome: ModelBatchOutcome) =>
        hasSeveralModels
          ? `${outcome.model.title} – ${outcome.language.name}`
          : outcome.language.name

      const hasReport = outcomes.some(shouldReportBatchOutcome)

      if (!hasReport) {
        notifyBatchTranslationResult(outcomes, {
          labelOutcome,
          labelField: labelModelField,
          successMessage: panel.t(
            'johannschopplich.content-translator.notification.batchTranslated',
          ),
          nothingToTranslateMessage: plan.nothingToTranslateMessage,
        })
      }

      isTranslating.value = false
      await refresh()
      panel.view.isLoading = false

      if (hasReport) {
        // Opened after the refresh, so the saved languages are on screen before
        // the dialog covers them.
        panel.notification.close()
        openBatchReport(outcomes, {
          labelOutcome,
          labelField: labelModelField,
          messageKey: hasSeveralModels
            ? 'johannschopplich.content-translator.batchReport.modelsMessage'
            : 'johannschopplich.content-translator.batchReport.message',
        })
      }
    } catch (error) {
      isTranslating.value = false
      panel.view.isLoading = false
      console.error('Failed to batch translate content:', error)
      panel.notification.error((error as Error).message)
    }
  }

  async function planBatchModels(
    hostPath: string,
    host: BatchCandidate | undefined,
    selectedLanguages: PanelLanguageInfo[],
    hostHeldBackOutcome?: HeldBackOutcome,
  ) {
    const globalConfig = resolveTranslatorConfig(config.value!)

    return planBatchRun(host, hasCascade.value ? await getCascadeCandidates(hostPath) : [], {
      selectedLanguages,
      defaultLanguageCode: defaultLanguage.code,
      hostHeldBackOutcome,
      settings: {
        fieldTypes: fieldTypes.value,
        includeFields: includeFields.value,
        excludeFields: excludeFields.value,
        kirbyTags: kirbyTags.value,
        isTitleTranslationEnabled: isTitleTranslationEnabled.value === true,
        isSlugTranslationEnabled: isSlugTranslationEnabled.value === true,
      },
      globalFieldLists: {
        includeFields: globalConfig.includeFields,
        excludeFields: globalConfig.excludeFields,
      },
    })
  }

  async function saveBatchModels(
    models: BatchModel[],
    {
      strategy,
      onProgress,
    }: {
      strategy: TranslationStrategy
      onProgress?: (completed: number, total: number) => void
    },
  ) {
    return await runBatchTranslation(models, {
      sourceLanguage: defaultLanguage,
      strategy,
      concurrency: batchConcurrency.value,
      write: (request) =>
        panel.api.post<BatchWriteResponse>(BATCH_WRITE_API_ROUTE, request, {
          silent: true,
        }),
      onProgress,
    })
  }

  /**
   * Translates the cascade of the host at `hostPath` into the target language
   * and saves it. The cascade is always translated from the default language,
   * even when the host's fields came from another language.
   */
  async function translateCascade(
    hostPath: string,
    targetLanguage: PanelLanguageInfo,
    strategy: TranslationStrategy,
  ) {
    if (!hasCascade.value || targetLanguage.default) return []

    return await saveBatchModels(await planBatchModels(hostPath, undefined, [targetLanguage]), {
      strategy,
      onProgress: notifyBatchProgress,
    })
  }

  function fetchBatchStatus(path: string) {
    return panel.api.get<BatchStatusResponse>(BATCH_STATUS_API_ROUTE, { path }, { silent: true })
  }

  function fetchCascade(path: string) {
    return panel.api.get<BatchCandidateResponse[]>(CASCADE_API_ROUTE, { path }, { silent: true })
  }

  /**
   * Describes the cascade of the model at `path` for the dialog that starts a
   * run, or returns nothing without a cascaded model.
   */
  async function getCascadeHelp(path: string) {
    if (!hasCascade.value) return

    let cascade: BatchCandidateResponse[]

    // The help is optional, so a failed request must not keep the dialog from
    // opening. The run requests the cascade again and reports the error.
    try {
      cascade = await fetchCascade(path)
    } catch (error) {
      console.error('Failed to load the cascade:', error)
      return
    }

    if (cascade.length === 0) return

    return translatePlural(
      panel.t,
      'johannschopplich.content-translator.dialog.cascadeHelp',
      { models: describeCascadeModels(cascade.map((model) => model.path)) },
      cascade.length,
    )
  }

  /**
   * Names the pages and the files among the paths in the Panel's language, as
   * in "3 pages and 2 files".
   */
  function describeCascadeModels(paths: string[]) {
    const fileCount = paths.filter(isFileModelPath).length
    const pageCount = paths.length - fileCount
    const countLabels = [['pages', pageCount] as const, ['files', fileCount] as const]
      .filter(([, count]) => count > 0)
      .map(([key, count]) =>
        translatePlural(
          panel.t,
          `johannschopplich.content-translator.cascade.${key}`,
          { count },
          count,
        ),
      )

    return countLabels.length === 2
      ? panel.t('johannschopplich.content-translator.cascade.and', {
          first: countLabels[0],
          second: countLabels[1],
        })
      : (countLabels[0] ?? '')
  }

  async function getCascadeCandidates(hostPath: string): Promise<BatchCandidate[]> {
    const cascade = await fetchCascade(hostPath)

    return await pAll(
      cascade.map((model) => () => loadBatchCandidate(model)),
      {
        concurrency: batchConcurrency.value,
      },
    )
  }

  async function loadBatchCandidate<Model extends BatchCandidateResponse>(model: Model) {
    const defaultLanguageData = await getModelData(model.path)

    return {
      ...model,
      isHomePage: defaultLanguageData.id === homePageId.value,
      isErrorPage: defaultLanguageData.id === errorPageId.value,
      defaultLanguageData,
    }
  }

  /** `currentContent` and `updateContent` read and write the form of whichever view is open. */
  function isViewOpen(path: string, languageCode: string) {
    return modelPath.value === path && panel.language.code === languageCode
  }

  return {
    isImportEnabled,
    importFrom,
    isBatchTranslationEnabled,
    strategyName,

    fields,
    hasAnyStrategy,
    missingStrategyMessage,
    isContentEditable,

    initializeConfig,
    importModelContent,
    translateModelContent,
    batchTranslateModelContent,
    batchTranslateFromCoverage,
    getCascadeHelp,
  }
}
