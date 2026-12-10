import type { TranslationUnit } from '../../../src/panel/translation/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DeepLStrategy } from '../../../src/panel/translation/strategies'

const mockApiPost = vi.fn()

vi.mock('kirbyuse', async () => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...baseKirbyuseMock(),
    usePanel: () => ({ api: { post: mockApiPost } }),
  }
})

// eslint-disable-next-line test/prefer-lowercase-title
describe('DeepLStrategy', () => {
  const defaultOptions = {
    targetLanguage: { code: 'de', name: 'German' },
    kirbyTags: {},
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('batch translation', () => {
    it('posts all texts to translate-units in one request', async () => {
      mockApiPost.mockResolvedValueOnce({ texts: ['Hallo', 'Welt'] })

      const strategy = new DeepLStrategy()
      const units: TranslationUnit[] = [
        { text: 'Hello', fieldKey: 'title' },
        { text: 'World', fieldKey: 'subtitle' },
      ]

      const results = await strategy.execute(units, defaultOptions)

      expect(mockApiPost).toHaveBeenCalledOnce()
      expect(mockApiPost).toHaveBeenCalledWith(
        '__content-translator__/translate-units',
        expect.objectContaining({
          texts: ['Hello', 'World'],
          targetLanguage: 'de',
        }),
      )
      expect(results).toEqual(['Hallo', 'Welt'])
    })
  })
})
