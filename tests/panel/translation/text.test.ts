import type { PanelLanguageInfo } from 'kirby-types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DeepLStrategy } from '../../../src/panel/translation/strategies'
import { translateText } from '../../../src/panel/translation/text'

const mockApiPost = vi.fn()

vi.mock('kirbyuse', async () => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...baseKirbyuseMock(),
    usePanel: () => ({ api: { post: mockApiPost } }),
  }
})

const GERMAN = { code: 'de', name: 'Deutsch' } as PanelLanguageInfo

describe('translateText', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('falls back to the source text when the strategy returns no result', async () => {
    mockApiPost.mockResolvedValueOnce({ texts: [] })

    const result = await translateText('Hello', {
      strategy: new DeepLStrategy(),
      targetLanguage: GERMAN,
      fieldKey: 'title',
    })

    expect(result.text).toBe('Hello')
    expect(result.result).toEqual({
      translatableCount: 1,
      translatedCount: 0,
      rejections: [{ fieldKey: 'title', reason: 'missing translation' }],
    })
  })
})
