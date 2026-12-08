import type { PanelLanguageInfo } from 'kirby-types'
import type { BatchStatusResponse, CoverageMissingFields } from '../types'
import type { BatchModel, BatchTarget, HeldBackOutcome } from './batch'

export interface BatchCandidate extends Omit<BatchModel, 'targets' | 'isTitleChangeAllowed'> {
  status: BatchStatusResponse
  missingFields?: CoverageMissingFields[]
}

/**
 * Decides which selected languages a batch translation runs for the host of an
 * open view and for each model it saves from the saved default language, and
 * holds back the rest.
 */
export function planBatchRun(
  viewHost: BatchCandidate | undefined,
  savedModels: BatchCandidate[],
  {
    selectedLanguages,
    defaultLanguageCode,
  }: {
    selectedLanguages: PanelLanguageInfo[]
    defaultLanguageCode: string
  },
): BatchModel[] {
  return [
    ...(viewHost ? [planModel(viewHost)] : []),
    ...savedModels.map((candidate) =>
      planModel(candidate, holdBackSavedModel(candidate.status, defaultLanguageCode)),
    ),
  ]

  function planModel(
    { status, missingFields, ...candidate }: BatchCandidate,
    modelHeldBackOutcome?: HeldBackOutcome,
  ): BatchModel {
    return {
      ...candidate,
      isTitleChangeAllowed: status.isTitleChangeAllowed,
      targets: selectedLanguages.flatMap((language): BatchTarget[] => {
        const languageMissingFields = missingFields?.find(
          (entry) => entry.language === language.code,
        )
        if (missingFields && !languageMissingFields) return []

        const heldBackOutcome =
          modelHeldBackOutcome ??
          (status.languagesWithUnsavedChanges.includes(language.code)
            ? ({ status: 'unsavedChanges' } as const)
            : undefined)

        return [
          {
            language,
            ...(heldBackOutcome && { heldBackOutcome }),
            ...(languageMissingFields && {
              missingFields: {
                fields: languageMissingFields.fields,
                isTitleMissing: languageMissingFields.isTitleMissing,
                isSlugMissing: languageMissingFields.isSlugMissing,
              },
            }),
          },
        ]
      }),
    }
  }
}

/**
 * Holds back a model that cannot be saved, or whose translation from the saved
 * default language would miss unsaved changes.
 */
export function holdBackSavedModel(
  status: BatchStatusResponse,
  defaultLanguageCode: string,
): HeldBackOutcome | undefined {
  if (!status.isUpdateAllowed) return { status: 'forbidden' }
  if (status.lockedBy !== null) return { status: 'locked', lockedBy: status.lockedBy }
  if (status.languagesWithUnsavedChanges.includes(defaultLanguageCode)) {
    return { status: 'unsavedChanges', isDefaultLanguageUnsaved: true }
  }
}
