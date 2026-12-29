import type {
  KirbyBlock,
  KirbyBlocksFieldProps,
  KirbyFieldProps,
  KirbyLayoutFieldProps,
  KirbyTagsFieldProps,
} from 'kirby-types'
import { isObject } from 'utilful'

/**
 * Checks whether a block carries translatable content and is not hidden.
 * Kirby's `code` block keeps its code in a `textarea` field, so it is skipped.
 */
export function isBlockTranslatable(block: KirbyBlock) {
  return (
    isObject(block.content) && block.id != null && block.isHidden !== true && block.type !== 'code'
  )
}

/**
 * A tags field that accepts only its options stores their values, which a
 * translation would no longer match.
 */
export function isVerbatimField(field: KirbyFieldProps & { 'content-translator'?: unknown }) {
  return (
    field['content-translator'] === false ||
    (field.type === 'tags' && (field as KirbyTagsFieldProps).accept === 'options')
  )
}

export function flattenTabFields(
  fieldsets: KirbyBlocksFieldProps['fieldsets'] | KirbyLayoutFieldProps['fieldsets'],
  block: KirbyBlock,
): Record<string, KirbyFieldProps> {
  const flattenedFields: Record<string, KirbyFieldProps> = {}
  const blockFieldset = fieldsets[block.type]

  if (!blockFieldset?.tabs) {
    return flattenedFields
  }

  for (const tab of Object.values(blockFieldset.tabs)) {
    Object.assign(flattenedFields, tab.fields)
  }

  return flattenedFields
}
