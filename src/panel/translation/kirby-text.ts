import type { KirbyTagRules } from './types'

/** Must match `KirbyText::PLACEHOLDER_PATTERN` in PHP for ASCII whitespace. */
export const PLACEHOLDER_PATTERN = /<c(\d+)\s*\/>/g

/** Mirrors Kirby's `Kirby\Text\KirbyTag` shape: type, optional value, attrs in source order. */
interface KirbyTag {
  type: string
  value: string | undefined
  attrs: [name: string, value: string][]
}

/**
 * Keeps a parenthetical such as `(Note: …)` as prose unless its type is in
 * `kirbyTags.types`. Unlike Kirby, it still splits a KirbyTag inside such a
 * parenthetical.
 */
export function splitKirbyText(text: string, kirbyTags: KirbyTagRules) {
  const tagSpans = findKirbyTags(text, kirbyTags.types)

  const proseParts: string[] = []
  const attrValues: string[] = []
  const tagSlots: {
    tag: KirbyTag
    attrIndices: Map<string, number>
  }[] = []

  let cursor = 0
  for (const [start, end] of tagSpans) {
    proseParts.push(text.slice(cursor, start))
    proseParts.push(`<c${tagSlots.length}/>`)

    const tag = parseKirbyTag(text.slice(start, end))
    const translatableAttrs = kirbyTags.attributes[tag.type] ?? []
    const attrIndices = new Map<string, number>()

    if (translatableAttrs.includes('value') && tag.value) {
      attrIndices.set('value', attrValues.length)
      attrValues.push(tag.value)
    }
    for (const [name, attrValue] of tag.attrs) {
      if (translatableAttrs.includes(name) && attrValue) {
        attrIndices.set(name, attrValues.length)
        attrValues.push(attrValue)
      }
    }

    tagSlots.push({ tag, attrIndices })
    cursor = end
  }
  proseParts.push(text.slice(cursor))

  const unitTexts = [proseParts.join(''), ...attrValues]

  function restore(translatedUnitTexts: string[]): string {
    if (translatedUnitTexts.length !== unitTexts.length) {
      throw new Error(
        `Expected ${unitTexts.length} translations, got ${translatedUnitTexts.length}`,
      )
    }

    const translatedProse = translatedUnitTexts[0] ?? ''
    const translatedAttrs = translatedUnitTexts.slice(1)

    return translatedProse.replace(PLACEHOLDER_PATTERN, (_, slotIndex) => {
      const slot = tagSlots[Number.parseInt(slotIndex, 10)]
      if (!slot) return ''
      return rebuildKirbyTag(slot.tag, slot.attrIndices, translatedAttrs)
    })
  }

  return { unitTexts, restore }
}

function findKirbyTags(text: string, tagTypes: readonly string[]): [start: number, end: number][] {
  const spans: [number, number][] = []
  const opener = /\(([\w-]+):/g
  // End of the most recently extracted span; matches inside it are skipped
  // so nested `(` inside a tag's value never start a new tag.
  let lastEnd = 0
  for (const match of text.matchAll(opener)) {
    const start = match.index
    if (start < lastEnd || !tagTypes.includes(match[1]!.toLowerCase())) continue
    let depth = 0
    let i = start
    while (i < text.length) {
      if (text[i] === '(') depth++
      else if (text[i] === ')') {
        depth--
        if (depth === 0) {
          spans.push([start, i + 1])
          lastEnd = i + 1
          break
        }
      }
      i++
    }
  }
  return spans
}

// Treats every `name:` token as an attribute boundary. The `kirbyTags` config
// lists which attrs to translate, not which are valid – restricting boundaries
// to it would let non-translatable attrs (class, rel, …) leak into values.
function parseKirbyTag(rawTag: string): KirbyTag {
  const body = rawTag.slice(1, -1)
  const colonIndex = body.indexOf(':')
  const type = body.slice(0, colonIndex).trim().toLowerCase()
  const rest = body.slice(colonIndex + 1)

  const boundary = /(?:^|\s+)([a-z][\w-]*):(?=\s|$)/gi
  const matches: { name: string; index: number; matchEnd: number }[] = []
  for (const match of rest.matchAll(boundary)) {
    matches.push({
      name: match[1]!.toLowerCase(),
      index: match.index,
      matchEnd: match.index + match[0].length,
    })
  }

  const valueEnd = matches.length === 0 ? rest.length : matches[0]!.index
  const rawValue = rest.slice(0, valueEnd).trim()
  const value = rawValue === '' ? undefined : rawValue

  const attrs: [string, string][] = []
  for (let i = 0; i < matches.length; i++) {
    const current = matches[i]!
    const next = matches[i + 1]
    const start = current.matchEnd
    const end = next ? next.index : rest.length
    attrs.push([current.name, rest.slice(start, end).trim()])
  }

  return {
    type,
    value,
    attrs,
  }
}

function rebuildKirbyTag(
  tag: KirbyTag,
  attrIndices: Map<string, number>,
  translatedAttrs: string[],
) {
  const parts: string[] = []

  const valueIndex = attrIndices.get('value')
  const value = valueIndex !== undefined ? translatedAttrs[valueIndex] : tag.value
  parts.push(value ? `${tag.type}: ${value}` : tag.type)

  for (const [name, originalValue] of tag.attrs) {
    const attrIndex = attrIndices.get(name)
    const finalValue = attrIndex !== undefined ? translatedAttrs[attrIndex] : originalValue
    if (finalValue) {
      parts.push(`${name}: ${finalValue}`)
    }
  }

  return `(${parts.join(' ')})`
}
