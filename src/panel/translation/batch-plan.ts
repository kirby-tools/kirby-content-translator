import type { PanelLanguageInfo } from 'kirby-types'
import type { BatchStatusResponse, CoverageMissingFields } from '../types'
import type { BatchModel, BatchTarget, HeldBackOutcome } from './batch'

export interface BatchCandidate extends Omit<BatchModel, 'targets' | 'isTitleChangeAllowed'> {
  status: BatchStatusResponse
  missingFields?: CoverageMissingFields[]
}

/**
 * Decides which selected languages of the host and of each cascaded model a
 * batch translation runs, and holds back the rest.
 */
export function planBatchRun(
  host: BatchCandidate | undefined,
  cascade: BatchCandidate[],
  {
    selectedLanguages,
    defaultLanguageCode,
    hostHeldBackOutcome,
  }: {
    selectedLanguages: PanelLanguageInfo[]
    defaultLanguageCode: string
    hostHeldBackOutcome?: HeldBackOutcome
  },
): BatchModel[] {
  return [
    // The host is absent from a single-language translation, which leaves its
    // fields in the form for review.
    ...(host ? [planModel(host, hostHeldBackOutcome)] : []),
    ...cascade.map((candidate) =>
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
