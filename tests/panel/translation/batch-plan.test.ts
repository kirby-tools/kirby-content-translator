import type { PanelLanguageInfo } from 'kirby-types'
import type { BatchCandidate } from '../../../src/panel/translation/batch-plan'
import type { BatchStatusResponse } from '../../../src/panel/types'
import { describe, expect, it } from 'vitest'
import { holdBackSavedModel, planBatchRun } from '../../../src/panel/translation/batch-plan'
import { field, modelOptions } from '../utils'

const GERMAN = { code: 'de', name: 'Deutsch' } as PanelLanguageInfo
const FRENCH = { code: 'fr', name: 'Français' } as PanelLanguageInfo

function createCandidate(path: string, status: Partial<BatchStatusResponse> = {}): BatchCandidate {
  return {
    path,
    title: path,
    options: modelOptions(),
    isHomePage: false,
    isErrorPage: false,
    defaultLanguageData: { id: path, title: path, content: {} },
    fields: { text: field({ type: 'text', name: 'text' }) },
    status: {
      isUpdateAllowed: true,
      isTitleChangeAllowed: true,
      lockedBy: null,
      languagesWithUnsavedChanges: [],
      ...status,
    },
  }
}

function createPlanOptions() {
  return {
    selectedLanguages: [GERMAN, FRENCH],
    defaultLanguageCode: 'en',
  }
}

describe('planBatchRun', () => {
  it('gives each target of a host with missingFields the fields of its language, and plans no target for a language without an entry', () => {
    const host = {
      ...createCandidate('pages/notes'),
      missingFields: [
        { language: 'de', fields: ['text'], isTitleMissing: true, isSlugMissing: true },
      ],
    }

    const models = planBatchRun(host, [], createPlanOptions())

    expect(models[0]!.targets).toEqual([
      {
        language: GERMAN,
        missingFields: { fields: ['text'], isTitleMissing: true, isSlugMissing: true },
      },
    ])
  })

  it('keeps translating a host with unsaved changes in the default language', () => {
    const models = planBatchRun(
      createCandidate('pages/notes', { languagesWithUnsavedChanges: ['en'] }),
      [],
      createPlanOptions(),
    )

    expect(models[0]!.targets).toEqual([{ language: GERMAN }, { language: FRENCH }])
  })
})

describe('holdBackSavedModel', () => {
  it('holds back a model the editor may not update as forbidden, even while it is locked', () => {
    const { status } = createCandidate('pages/notes', { isUpdateAllowed: false, lockedBy: 'Ada' })

    expect(holdBackSavedModel(status, 'en')).toEqual({ status: 'forbidden' })
  })
})
