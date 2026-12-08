import type { PanelLanguageInfo } from 'kirby-types'
import type { BatchModel, BatchTarget } from '../../../src/panel/translation/batch'
import type { TranslationStrategy } from '../../../src/panel/translation/types'
import type { BatchWriteRequest, BatchWriteResponse } from '../../../src/panel/types'
import { describe, expect, it, vi } from 'vitest'
import { runBatchTranslation } from '../../../src/panel/translation/batch'
import { field, modelOptions } from '../utils'

// The strategies behind the `translation` barrel import `kirbyuse`, which reads
// `window` on load.
vi.mock('kirbyuse', async () => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return baseKirbyuseMock()
})

const ENGLISH = {
  code: 'en',
  name: 'English',
  default: true,
} as PanelLanguageInfo
const GERMAN = { code: 'de', name: 'Deutsch' } as PanelLanguageInfo
const FRENCH = { code: 'fr', name: 'Français' } as PanelLanguageInfo

const suffixStrategy: TranslationStrategy = {
  execute: async (units, { targetLanguage }) =>
    units.map((unit) => `${unit.text} (${targetLanguage.code})`),
}

const titleRejectingStrategy: TranslationStrategy = {
  execute: async (units) =>
    units.map((unit) =>
      unit.fieldKey === 'title' ? { reason: 'missing translation' } : `${unit.text} (de)`,
    ),
}

function createBatchModel(
  path: string,
  title: string,
  {
    targets = [{ language: GERMAN }, { language: FRENCH }] as BatchTarget[],
    title: isTitleEnabled = false,
    slug: isSlugEnabled = false,
    isTitleChangeAllowed = true,
  } = {},
): BatchModel {
  return {
    path,
    title,
    isHomePage: false,
    isErrorPage: false,
    defaultLanguageData: { id: path, title, content: { text: 'Hello' } },
    fields: { text: field({ type: 'text', name: 'text' }) },
    targets,
    options: modelOptions({ title: isTitleEnabled, slug: isSlugEnabled }),
    isTitleChangeAllowed,
  }
}

const NOTES_PAGE = createBatchModel('pages/notes', 'Notes')
const COVER_FILE = createBatchModel('pages/notes/files/cover.jpg', 'cover.jpg')

function createWrite(
  respond: (request: BatchWriteRequest) => BatchWriteResponse = () => ({
    status: 'saved',
  }),
) {
  return vi.fn(async (request: BatchWriteRequest) => respond(request))
}

function createBatchOptions(
  write: (request: BatchWriteRequest) => Promise<BatchWriteResponse>,
  strategy = suffixStrategy,
) {
  return {
    sourceLanguage: ENGLISH,
    resolveStrategy: () => strategy,
    resolveKirbyTagRules: () => ({ types: [], attributes: {} }),
    concurrency: 1,
    write,
  }
}

describe('runBatchTranslation', () => {
  it("writes every model into every target language under the model's path", async () => {
    const write = createWrite()

    await runBatchTranslation([NOTES_PAGE, COVER_FILE], createBatchOptions(write))

    expect(write.mock.calls.map(([request]) => request)).toEqual([
      expect.objectContaining({
        path: 'pages/notes',
        language: 'de',
        content: { text: 'Hello (de)' },
      }),
      expect.objectContaining({
        path: 'pages/notes',
        language: 'fr',
        content: { text: 'Hello (fr)' },
      }),
      expect.objectContaining({
        path: 'pages/notes/files/cover.jpg',
        language: 'de',
        content: { text: 'Hello (de)' },
      }),
      expect.objectContaining({
        path: 'pages/notes/files/cover.jpg',
        language: 'fr',
        content: { text: 'Hello (fr)' },
      }),
    ])
  })

  it('names the model and the target language in every outcome', async () => {
    const outcomes = await runBatchTranslation(
      [NOTES_PAGE, COVER_FILE],
      createBatchOptions(createWrite()),
    )

    expect(outcomes.map(({ model, language, status }) => [model, language, status])).toEqual([
      [NOTES_PAGE, GERMAN, 'saved'],
      [NOTES_PAGE, FRENCH, 'saved'],
      [COVER_FILE, GERMAN, 'saved'],
      [COVER_FILE, FRENCH, 'saved'],
    ])
  })

  it('translates each model with the strategy resolveStrategy returns for it', async () => {
    const coverStrategy: TranslationStrategy = {
      execute: async (units) => units.map((unit) => `${unit.text} (cover)`),
    }
    const write = createWrite()

    await runBatchTranslation([NOTES_PAGE, COVER_FILE], {
      ...createBatchOptions(write),
      resolveStrategy: (model) => (model === COVER_FILE ? coverStrategy : suffixStrategy),
    })

    const coverWrites = write.mock.calls.filter(([request]) => request.path === COVER_FILE.path)
    const notesWrites = write.mock.calls.filter(([request]) => request.path === NOTES_PAGE.path)

    expect(coverWrites.map(([request]) => request.content)).toEqual([
      { text: 'Hello (cover)' },
      { text: 'Hello (cover)' },
    ])
    expect(notesWrites.map(([request]) => request.content)).toEqual([
      { text: 'Hello (de)' },
      { text: 'Hello (fr)' },
    ])
  })

  it('stops only the locked model and keeps translating the others', async () => {
    const write = createWrite(({ path }) =>
      path === 'pages/notes' ? { status: 'locked', lockedBy: 'Ada' } : { status: 'saved' },
    )

    const outcomes = await runBatchTranslation([NOTES_PAGE, COVER_FILE], createBatchOptions(write))

    expect(outcomes.map(({ status }) => status)).toEqual(['locked', 'notStarted', 'saved', 'saved'])
    expect(write).toHaveBeenCalledTimes(3)
  })

  it('keeps translating the remaining languages of a model after the write for de threw', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const write = createWrite(({ language }) => {
      if (language === 'de') throw new Error('The provider refused the request')
      return { status: 'saved' }
    })

    const outcomes = await runBatchTranslation([NOTES_PAGE], createBatchOptions(write))

    expect(outcomes).toMatchObject([
      { status: 'failed', message: 'The provider refused the request' },
      { status: 'saved' },
    ])
    error.mockRestore()
  })

  it('turns a held-back target into its outcome in the order of the targets without calling write', async () => {
    const write = createWrite()
    const model = createBatchModel('pages/notes', 'Notes', {
      targets: [
        { language: GERMAN, heldBackOutcome: { status: 'unsavedChanges' } },
        { language: FRENCH },
      ],
    })

    const outcomes = await runBatchTranslation([model], createBatchOptions(write))

    expect(outcomes).toMatchObject([
      { model, language: GERMAN, status: 'unsavedChanges' },
      { model, language: FRENCH, status: 'saved' },
    ])
    expect(write.mock.calls.map(([{ language }]) => language)).toEqual(['fr'])
  })

  it('sends only the missingFields of a target and keeps a title the target holds', async () => {
    const write = createWrite()
    const model = {
      ...createBatchModel('pages/notes', 'Notes', {
        title: true,
        targets: [
          {
            language: GERMAN,
            missingFields: { fields: ['teaser'], isTitleMissing: false, isSlugMissing: true },
          },
          {
            language: FRENCH,
            missingFields: {
              fields: ['text', 'teaser'],
              isTitleMissing: true,
              isSlugMissing: true,
            },
          },
        ],
      }),
      defaultLanguageData: {
        id: 'notes',
        title: 'Notes',
        content: { text: 'Hello', teaser: 'Short' },
      },
      fields: {
        text: field({ type: 'text', name: 'text' }),
        teaser: field({ type: 'text', name: 'teaser' }),
      },
    }

    await runBatchTranslation([model], createBatchOptions(write))

    expect(write.mock.calls.map(([request]) => request)).toEqual([
      { path: 'pages/notes', language: 'de', content: { teaser: 'Short (de)' } },
      {
        path: 'pages/notes',
        language: 'fr',
        content: { text: 'Hello (fr)', teaser: 'Short (fr)' },
        title: 'Notes (fr)',
      },
    ])
  })

  it('keeps a slug the target holds while it fills the title', async () => {
    const write = createWrite()
    const model = createBatchModel('pages/notes', 'Notes', {
      title: true,
      slug: true,
      targets: [
        {
          language: FRENCH,
          missingFields: { fields: ['text'], isTitleMissing: true, isSlugMissing: false },
        },
      ],
    })

    await runBatchTranslation([model], createBatchOptions(write))

    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Notes (fr)', slug: undefined }),
    )
  })

  it('opens onProgress at 0 and counts every target of every model in its total', async () => {
    const onProgress = vi.fn()

    await runBatchTranslation([NOTES_PAGE, COVER_FILE], {
      ...createBatchOptions(createWrite()),
      onProgress,
    })

    expect(onProgress.mock.calls).toEqual([
      [0, 4],
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ])
  })

  it('leaves a held-back target out of the onProgress total', async () => {
    const onProgress = vi.fn()

    await runBatchTranslation(
      [
        createBatchModel('pages/notes', 'Notes', {
          targets: [
            {
              language: GERMAN,
              heldBackOutcome: { status: 'locked', lockedBy: 'Ada' },
            },
            { language: FRENCH },
          ],
        }),
      ],
      { ...createBatchOptions(createWrite()), onProgress },
    )

    expect(onProgress.mock.calls).toEqual([
      [0, 1],
      [1, 1],
    ])
  })

  it('never calls onProgress when every target is held back', async () => {
    const onProgress = vi.fn()

    await runBatchTranslation(
      [
        createBatchModel('pages/notes', 'Notes', {
          targets: [{ language: GERMAN, heldBackOutcome: { status: 'unsavedChanges' } }],
        }),
      ],
      { ...createBatchOptions(createWrite()), onProgress },
    )

    expect(onProgress).not.toHaveBeenCalled()
  })

  it('writes each model into its own target languages', async () => {
    const write = createWrite()

    await runBatchTranslation(
      [
        createBatchModel('pages/notes', 'Notes', {
          targets: [{ language: FRENCH }],
        }),
        COVER_FILE,
      ],
      createBatchOptions(write),
    )

    expect(write.mock.calls.map(([{ path, language }]) => [path, language])).toEqual([
      ['pages/notes', 'fr'],
      ['pages/notes/files/cover.jpg', 'de'],
      ['pages/notes/files/cover.jpg', 'fr'],
    ])
  })

  it('writes a translated title only for a page with options.title', async () => {
    const write = createWrite()
    const models = [
      createBatchModel('pages/notes', 'Notes', {
        targets: [{ language: GERMAN }],
        title: true,
      }),
      createBatchModel('pages/about', 'About', {
        targets: [{ language: GERMAN }],
      }),
      createBatchModel('pages/notes/files/cover.jpg', 'cover.jpg', {
        targets: [{ language: GERMAN }],
        title: true,
      }),
    ]

    await runBatchTranslation(models, createBatchOptions(write))

    expect(write.mock.calls.map(([{ path, title }]) => [path, title])).toEqual([
      ['pages/notes', 'Notes (de)'],
      ['pages/about', undefined],
      ['pages/notes/files/cover.jpg', undefined],
    ])
  })

  it('writes no translated title for a page with isTitleChangeAllowed false', async () => {
    const write = createWrite()
    const model = createBatchModel('pages/notes', 'Notes', {
      targets: [{ language: GERMAN }],
      title: true,
      isTitleChangeAllowed: false,
    })

    await runBatchTranslation([model], createBatchOptions(write))

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ title: undefined }))
  })

  it('names the model in the warning for a rejected title', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await runBatchTranslation(
      [
        createBatchModel('pages/notes', 'Notes', {
          targets: [{ language: GERMAN }],
          title: true,
        }),
      ],
      createBatchOptions(createWrite(), titleRejectingStrategy),
    )

    expect(warn).toHaveBeenCalledWith(
      'Rejected "title" of "pages/notes" (de): missing translation. Keeping source text.',
    )
    warn.mockRestore()
  })

  it('withholds a rejected title from the write and reports the rejection', async () => {
    const write = createWrite()

    const [outcome] = await runBatchTranslation(
      [
        createBatchModel('pages/notes', 'Notes', {
          targets: [{ language: GERMAN }],
          title: true,
        }),
      ],
      createBatchOptions(write, titleRejectingStrategy),
    )

    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        content: { text: 'Hello (de)' },
        title: undefined,
      }),
    )
    expect(outcome).toMatchObject({
      status: 'saved',
      result: {
        translatableCount: 2,
        translatedCount: 1,
        rejections: [{ fieldKey: 'title', reason: 'missing translation' }],
      },
    })
  })
})
