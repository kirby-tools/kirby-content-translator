import type {
  KirbyBlock,
  KirbyBlocksFieldProps,
  KirbyEntriesFieldProps,
  KirbyFieldProps,
  KirbyLayout,
  KirbyLayoutFieldProps,
  KirbyObjectFieldProps,
  KirbyStructureFieldProps,
} from 'kirby-types'
import type { CollectedTranslation, CollectorOptions, CollectorResult } from './types'
import { isObject } from 'utilful'
import { flattenTabFields, isBlockTranslatable, isVerbatimField } from '../utils/fields'
import { splitKirbyText } from './kirby-text'

interface CollectorContext {
  options: CollectorOptions
  translations: CollectedTranslation[]
  finalizers: (() => void)[]
}

/**
 * Emits every unit that holds content, including ones a provider would only
 * corrupt – `translateUnits` makes that call once, downstream, where it also
 * sees the units this function fans out of a KirbyText.
 */
export function collectTranslations(
  content: Record<string, unknown>,
  options: CollectorOptions,
): CollectorResult {
  const context: CollectorContext = {
    options,
    translations: [],
    finalizers: [],
  }

  // Apply include/exclude filters by narrowing the top-level fields.
  const { includeFields = [], excludeFields = [] } = options
  let { fields } = options

  if (includeFields.length || excludeFields.length) {
    fields = Object.fromEntries(
      Object.entries(fields).filter(([key]) => {
        if (includeFields.length && !includeFields.includes(key)) return false
        if (excludeFields.length && excludeFields.includes(key)) return false
        return true
      }),
    )
  }

  collectFromObject(content, fields, context)

  return {
    translations: context.translations,
    finalizers: context.finalizers,
  }
}

function collectFromObject(
  content: Record<string, unknown>,
  fields: Record<string, KirbyFieldProps>,
  context: CollectorContext,
  parentFieldKey?: string,
) {
  const { fieldTypes } = context.options

  for (const key in content) {
    const value = content[key]

    if (value === null || value === undefined || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (!fields[key]) continue
    if (fields[key].translate === false) continue
    if (isVerbatimField(fields[key])) continue
    if (!fieldTypes.includes(fields[key].type)) continue

    collectFromField(content, key, value, fields[key], context, parentFieldKey)
  }
}

function collectFromField(
  content: Record<string, unknown>,
  key: string,
  value: unknown,
  field: KirbyFieldProps,
  context: CollectorContext,
  parentFieldKey?: string,
) {
  const fieldKey = parentFieldKey ? `${parentFieldKey}.${key}` : key

  if (['list', 'text', 'writer'].includes(field.type)) {
    if (typeof value !== 'string' || !value) return

    context.translations.push({
      unit: {
        text: value,
        fieldKey,
      },
      apply(translatedText) {
        content[key] = translatedText
      },
    })
  }

  // KirbyTags are split out so their structure survives translation intact and
  // is reassembled in a finalizer once every unit came back.
  else if (['textarea', 'markdown'].includes(field.type)) {
    if (typeof value !== 'string' || !value) return

    const { unitTexts, restore } = splitKirbyText(value, context.options.kirbyTags)
    const translatedUnitTexts: string[] = Array.from({ length: unitTexts.length })

    for (const [i, unitText] of unitTexts.entries()) {
      context.translations.push({
        unit: { text: unitText, fieldKey },
        apply(translatedText) {
          translatedUnitTexts[i] = translatedText
        },
      })
    }

    context.finalizers.push(() => {
      content[key] = restore(translatedUnitTexts)
    })
  } else if (field.type === 'tags') {
    const tags = value
    if (!Array.isArray(tags) || !tags.length) return

    const text = (tags as string[]).join(' | ')
    context.translations.push({
      unit: {
        text,
        fieldKey,
      },
      apply(translatedText) {
        content[key] = translatedText.split('|').map((tag) => tag.trim())
      },
    })
  } else if (field.type === 'table') {
    collectFromTableField(fieldKey, value, context)
  } else if (field.type === 'structure' && Array.isArray(value)) {
    const structureField = field as KirbyStructureFieldProps
    for (const item of value) {
      if (isObject(item)) {
        collectFromObject(item, structureField.fields, context, fieldKey)
      }
    }
  } else if (field.type === 'entries' && Array.isArray(value)) {
    const entryField = (field as KirbyEntriesFieldProps).field
    if (!context.options.fieldTypes.includes(entryField.type)) return

    for (const [index, entry] of value.entries()) {
      collectFromField(
        value as unknown as Record<string, unknown>,
        String(index),
        entry,
        entryField,
        context,
        fieldKey,
      )
    }
  } else if (field.type === 'object' && isObject(value)) {
    const objectField = field as KirbyObjectFieldProps
    collectFromObject(value, objectField.fields, context, fieldKey)
  } else if (field.type === 'layout' && Array.isArray(value)) {
    const layoutField = field as KirbyLayoutFieldProps
    for (const layout of value as KirbyLayout[]) {
      for (const column of layout.columns ?? []) {
        for (const block of column.blocks ?? []) {
          if (!isBlockTranslatable(block)) continue
          if (!layoutField.fieldsets[block.type]) continue

          const blockFields = flattenTabFields(layoutField.fieldsets, block)
          collectFromObject(block.content, blockFields, context, fieldKey)
        }
      }
    }
  } else if (field.type === 'blocks' && Array.isArray(value)) {
    const blocksField = field as KirbyBlocksFieldProps
    for (const block of value as KirbyBlock[]) {
      if (!isBlockTranslatable(block)) continue
      if (!blocksField.fieldsets[block.type]) continue

      const blockFields = flattenTabFields(blocksField.fieldsets, block)
      collectFromObject(block.content, blockFields, context, fieldKey)
    }
  }
}

function collectFromTableField(fieldKey: string, value: unknown, context: CollectorContext) {
  // The table field hands the Panel decoded rows; the stored YAML never arrives here.
  if (!Array.isArray(value)) return

  for (const [rowIndex, row] of value.entries()) {
    if (!Array.isArray(row)) continue

    for (const [cellIndex, cell] of row.entries()) {
      if (!cell || typeof cell !== 'string' || !cell.trim()) continue

      context.translations.push({
        unit: {
          text: cell,
          fieldKey: `${fieldKey}[${rowIndex}][${cellIndex}]`,
        },
        apply(translatedText) {
          row[cellIndex] = translatedText
        },
      })
    }
  }
}
