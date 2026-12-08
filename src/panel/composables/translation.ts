import type { KirbyFieldProps, PanelLanguageInfo } from 'kirby-types'
import type { BatchModel, ModelBatchOutcome } from '../translation/batch'
import type { BatchCandidate } from '../translation/batch-plan'
import type { KirbyTagRules } from '../translation/types'
import type {
  BatchCandidateResponse,
  BatchStatusResponse,
  BatchWriteResponse,
  CoverageMissingFieldsResponse,
  ModelOptions,
  PluginConfig,
  PluginContextResponse,
  StrategyName,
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
import { planBatchRun } from '../translation/batch-plan'
import { planImport, planSingleTranslation } from '../translation/plan'
import { fieldLabel, shouldReportBatchOutcome } from '../translation/report'
import { mergeTranslationResults, reportRejections } from '../translation/result'
import { filterEligibleContent, isEligibleField } from '../utils/filter'
import { translatePlural } from '../utils/i18n'
import { isFileModelPath, isSiteModelPath, isUserModelPath } from '../utils/model-path'
import { createStrategy, resolveStrategyReadiness } from '../utils/strategy'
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

  // #region Host state
  /** Unset on the coverage dashboard, where every selected page brings its own. */
  const options = ref<ModelOptions>()
  const fields = ref<Record<string, KirbyFieldProps>>()
  // #endregion

  // #region Runtime state
  const strategyName = ref<StrategyName>('deepl')
  const config = ref<PluginConfig>()
  const kirbyTagTypes = ref<string[]>([])
  const batchConcurrency = computed(
    () => config.value?.batchConcurrency ?? DEFAULT_BATCH_TRANSLATION_CONCURRENCY,
  )
  const homePageId = ref<string>()
  const errorPageId = ref<string>()
  const hasAnyStrategy = ref(false)
  const missingStrategyMessage = ref<string>()

  // #endregion

  /**
   * Assigns the configuration and the options of the host synchronously. The
   * returned promise settles once the usable strategies are known – resolving
   * them asks Kirby Copilot for its configuration.
   */
  async function initializeConfig(context: PluginContextResponse, hostOptions?: ModelOptions) {
    options.value = hostOptions
    config.value = context.config
    kirbyTagTypes.value = context.kirbyTagTypes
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
  function hasEligibleFields() {
    return Object.entries(fields.value ?? {}).some(([name, field]) =>
      isEligibleField(name, field, options.value!),
    )
  }

  function describeNothingToTranslate() {
    return hasEligibleFields()
      ? panel.t('johannschopplich.content-translator.notification.nothingToTranslate')
      : panel.t('johannschopplich.content-translator.notification.noEligibleFields', {
          fieldTypes: options.value!.fieldTypes.join(', '),
        })
  }

  function resolveStrategy(systemPrompt: string | null) {
    return createStrategy(strategyName.value, systemPrompt ?? config.value?.ai?.systemPrompt)
  }

  function resolveKirbyTagRules(modelOptions: ModelOptions): KirbyTagRules {
    return { types: kirbyTagTypes.value, attributes: modelOptions.kirbyTags }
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

    const hostOptions = options.value!
    const { id, title, content } = await getModelData(path, sourceLanguage?.code)

    const eligibleContent = filterEligibleContent(content, {
      fields: fields.value!,
      fieldTypes: hostOptions.fieldTypes,
      includeFields: hostOptions.includeFields,
      excludeFields: hostOptions.excludeFields,
    })

    const plan = planImport({
      isHomePage: id === homePageId.value,
      isErrorPage: id === errorPageId.value,
      isFileModel: isFileModelPath(path),
      isSiteModel: isSiteModelPath(path),
      isUserModel: isUserModelPath(path),
      isTitleTranslationEnabled: hostOptions.title,
      isSlugTranslationEnabled: hostOptions.slug,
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

    const hostOptions = options.value!
    // Kirby's preview view titles itself "… | Preview".
    const title: string | undefined = currentContent.value.title || undefined
    const id: string = panel.view.props.id
    panel.view.isLoading = true
    isTranslating.value = true

    notifyProgress(panel.t('johannschopplich.content-translator.notification.translating'))

    try {
      const contentCopy: Record<string, unknown> = JSON.parse(JSON.stringify(currentContent.value))

      const strategy = resolveStrategy(hostOptions.systemPrompt)

      const contentResult = await translateContent(contentCopy, {
        strategy,
        sourceLanguage,
        targetLanguage,
        fieldTypes: hostOptions.fieldTypes,
        includeFields: hostOptions.includeFields,
        excludeFields: hostOptions.excludeFields,
        kirbyTags: resolveKirbyTagRules(hostOptions),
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
        isTitleTranslationEnabled: hostOptions.title,
        isSlugTranslationEnabled: hostOptions.slug,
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
        cascadeOutcomes = await translateCascade(path, targetLanguage)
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
          options: options.value!,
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
          nothingToTranslateMessage: describeNothingToTranslate(),
        }
      },
      () => panel.view.reload(),
    )
  }

  /**
   * Translates the missing fields of the pages with `pageIds` and of their
   * cascade into the selected languages, from their saved default language.
   */
  async function batchTranslateFromCoverage(
    pageIds: string[],
    selectedLanguages: PanelLanguageInfo[],
    refresh: () => unknown,
  ) {
    if (panel.view.isLoading || isTranslating.value) return

    await runBatch(async () => {
      const pages = await pAll(
        pageIds.map(
          (pageId) => () =>
            panel.api.get<CoverageMissingFieldsResponse>(
              COVERAGE_MISSING_FIELDS_API_ROUTE,
              { id: pageId },
              { silent: true },
            ),
        ),
        { concurrency: batchConcurrency.value },
      )
      // Two selected pages can name the same model in their cascade.
      const responsesByPath = new Map(
        pages.flatMap((page) => [page, ...page.cascade]).map((model) => [model.path, model]),
      )
      // A held-back page goes into the report instead of stopping the run.
      const models = planBatchRun(
        undefined,
        await loadBatchCandidates([...responsesByPath.values()]),
        { selectedLanguages, defaultLanguageCode: defaultLanguage.code },
      )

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

      const outcomes = await saveBatchModels(plan.models)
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
  ) {
    return planBatchRun(
      host,
      options.value!.hasCascade ? await loadBatchCandidates(await fetchCascade(hostPath)) : [],
      { selectedLanguages, defaultLanguageCode: defaultLanguage.code },
    )
  }

  async function saveBatchModels(models: BatchModel[]) {
    return await runBatchTranslation(models, {
      sourceLanguage: defaultLanguage,
      resolveStrategy: (model) => resolveStrategy(model.options.systemPrompt),
      resolveKirbyTagRules,
      concurrency: batchConcurrency.value,
      write: (request) =>
        panel.api.post<BatchWriteResponse>(BATCH_WRITE_API_ROUTE, request, {
          silent: true,
        }),
      onProgress: notifyBatchProgress,
    })
  }

  /**
   * Translates the cascade of the host at `hostPath` into the target language
   * and saves it. The cascade is always translated from the default language,
   * even when the host's fields came from another language.
   */
  async function translateCascade(hostPath: string, targetLanguage: PanelLanguageInfo) {
    if (!options.value!.hasCascade || targetLanguage.default) return []

    return await saveBatchModels(await planBatchModels(hostPath, undefined, [targetLanguage]))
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
    if (!options.value!.hasCascade) return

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

  async function loadBatchCandidates<Model extends BatchCandidateResponse>(models: Model[]) {
    return await pAll(
      models.map((model) => () => loadBatchCandidate(model)),
      { concurrency: batchConcurrency.value },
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
    options,
    fields,
    strategyName,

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
