import type { KirbyFieldProps, PanelLanguageInfo, PanelModelData } from 'kirby-types'
import type {
  BatchWriteRequest,
  BatchWriteResponse,
  CoverageMissingFields,
  ModelOptions,
} from '../types'
import type { ContentTranslationResult, KirbyTagRules, TranslationStrategy } from './types'
import pAll from 'p-all'
import { filterEligibleContent } from '../utils/filter'
import { isFileModelPath, isSiteModelPath, isUserModelPath } from '../utils/model-path'
import { translateContent } from './content'
import { planBatchLanguageTranslation } from './plan'
import { mergeTranslationResults, reportRejections } from './result'
import { translateTitle } from './text'

export interface BatchModel {
  /** Panel API path, such as `pages/notes+exploring` or `site`. */
  path: string
  /** Name in the report: the title of a page or the filename of a file. */
  title: string
  isHomePage: boolean
  isErrorPage: boolean
  defaultLanguageData: PanelModelData
  fields: Record<string, KirbyFieldProps>
  /** One per selected language, in the order of the report. */
  targets: BatchTarget[]
  options: ModelOptions
  isTitleChangeAllowed: boolean
}

export interface BatchTarget {
  language: PanelLanguageInfo
  heldBackOutcome?: HeldBackOutcome
  /**
   * Present on a run from the coverage dashboard only, which translates these
   * fields alone, the title only where it is missing, and the slug only where
   * both are.
   */
  missingFields?: Omit<CoverageMissingFields, 'language'>
}

export type HeldBackOutcome =
  | {
      status: 'unsavedChanges'
      isDefaultLanguageUnsaved?: boolean
    }
  | { status: 'locked'; lockedBy: string }
  | { status: 'forbidden' }

/** What became of one target language, with or without a model behind it. */
export type BatchOutcome = {
  language: PanelLanguageInfo
} & (
  | HeldBackOutcome
  | { status: 'failed'; message: string }
  | { status: 'notStarted'; lockedBy: string }
  | ({ status: 'saved'; result: ContentTranslationResult } & Pick<
      Extract<BatchWriteResponse, { status: 'saved' }>,
      'invalidFields' | 'titleError' | 'slugError'
    >)
)

export type ModelBatchOutcome = BatchOutcome & { model: BatchModel }

/**
 * Translates every model into each of its targets that is not held back and
 * saves each through `write`, returning one outcome per model and target: model
 * by model in input order, and within a model target by target. `onProgress`
 * reports the finished targets out of those not held back, starting at 0. A
 * target a lock stops before it starts never finishes, so the last call can
 * fall short of the total.
 */
export async function runBatchTranslation(
  models: BatchModel[],
  {
    sourceLanguage,
    resolveStrategy,
    resolveKirbyTagRules,
    concurrency,
    write,
    onProgress,
  }: {
    sourceLanguage: PanelLanguageInfo
    resolveStrategy: (model: BatchModel) => TranslationStrategy
    resolveKirbyTagRules: (options: ModelOptions) => KirbyTagRules
    concurrency: number
    write: (request: BatchWriteRequest) => Promise<BatchWriteResponse>
    onProgress?: (completedCount: number, total: number) => void
  },
): Promise<ModelBatchOutcome[]> {
  const pairs = models.flatMap((model) => model.targets.map((target) => ({ model, ...target })))
  const total = pairs.filter(({ heldBackOutcome }) => !heldBackOutcome).length
  const lockedByPath = new Map<string, string>()
  let completedCount = 0

  if (total > 0) onProgress?.(0, total)

  // A language of a model is isolated so one dead provider call cannot discard
  // what is already saved or stop what is still queued. A lock stops the
  // remaining languages of its model instead: Kirby refuses every further
  // write to that model while the lock holds.
  return await pAll(
    pairs.map(
      ({ heldBackOutcome, missingFields, ...pair }) =>
        async (): Promise<ModelBatchOutcome> => {
          if (heldBackOutcome) return { ...pair, ...heldBackOutcome }

          const lockedBy = lockedByPath.get(pair.model.path)

          if (lockedBy !== undefined) {
            return { ...pair, status: 'notStarted', lockedBy }
          }

          try {
            const outcome = await translatePair(pair, missingFields)
            if (outcome.status === 'locked') {
              lockedByPath.set(pair.model.path, outcome.lockedBy)
            }
            return outcome
          } catch (error) {
            console.error(
              `Failed to translate "${pair.model.path}" into "${pair.language.code}":`,
              error,
            )
            return {
              ...pair,
              status: 'failed',
              message: error instanceof Error ? error.message : String(error),
            }
          } finally {
            onProgress?.(++completedCount, total)
          }
        },
    ),
    { concurrency },
  )

  async function translatePair(
    pair: Pick<ModelBatchOutcome, 'model' | 'language'>,
    missingFields: BatchTarget['missingFields'],
  ): Promise<ModelBatchOutcome> {
    const { model, language: targetLanguage } = pair
    const { options } = model
    const strategy = resolveStrategy(model)

    let eligibleContent = filterEligibleContent(model.defaultLanguageData.content, {
      fields: model.fields,
      fieldTypes: options.fieldTypes,
      includeFields: options.includeFields,
      excludeFields: options.excludeFields,
    })

    if (missingFields) {
      eligibleContent = Object.fromEntries(
        Object.entries(eligibleContent).filter(([key]) => missingFields.fields.includes(key)),
      )
    }

    const shouldTranslateTitle = missingFields?.isTitleMissing ?? true
    const shouldTranslateSlug = shouldTranslateTitle && (missingFields?.isSlugMissing ?? true)

    const contentCopy = JSON.parse(JSON.stringify(eligibleContent))

    const contentResult = await translateContent(contentCopy, {
      strategy,
      sourceLanguage,
      targetLanguage,
      fieldTypes: options.fieldTypes,
      includeFields: options.includeFields,
      excludeFields: options.excludeFields,
      kirbyTags: resolveKirbyTagRules(options),
      fields: model.fields,
    })

    reportRejections(contentResult, targetLanguage, model.path)

    const plan = planBatchLanguageTranslation({
      isHomePage: model.isHomePage,
      isErrorPage: model.isErrorPage,
      isFileModel: isFileModelPath(model.path),
      isSiteModel: isSiteModelPath(model.path),
      isUserModel: isUserModelPath(model.path),
      isTitleTranslationEnabled:
        options.title && model.isTitleChangeAllowed && shouldTranslateTitle,
      isSlugTranslationEnabled: options.slug && shouldTranslateSlug,
      isTargetLanguageDefault: targetLanguage.default === true,
    })

    const languageResults = [contentResult]
    let title: string | undefined

    if (plan.shouldRequestTitleTranslation) {
      const translatedTitle = await translateTitle(model.defaultLanguageData.title!, {
        strategy,
        targetLanguage,
        sourceLanguage,
        modelPath: model.path,
      })
      languageResults.push(translatedTitle.result)
      title = translatedTitle.text
    }

    // The server builds the slug from the translated title, with the slug
    // rules of the target language.
    const response = await write({
      path: model.path,
      language: targetLanguage.code,
      content: contentCopy,
      title: plan.shouldPatchTitle ? title : undefined,
      slug: plan.shouldPatchSlug ? title : undefined,
    })

    if (response.status !== 'saved') return { ...pair, ...response }

    return {
      ...pair,
      ...response,
      result: mergeTranslationResults(languageResults),
    }
  }
}
