<script setup lang="ts">
import type { PropType } from 'vue'
import type { CoverageLabels, TranslationTreeEntry } from '../../types'
import { computed } from 'vue'

const props = defineProps({
  item: {
    type: Object as PropType<TranslationTreeEntry>,
    required: true,
  },
  level: {
    type: Number,
    required: true,
  },
  labels: {
    type: Object as PropType<CoverageLabels>,
    required: true,
  },
  isSelecting: Boolean,
  selectedIds: {
    type: Object as PropType<Set<string>>,
    required: true,
  },
})

const emit = defineEmits<{
  (event: 'toggle', item: TranslationTreeEntry): void
  (event: 'navigate', link: string): void
  (event: 'select', item: TranslationTreeEntry): void
}>()

const arrowIcon = computed(() => {
  if (props.item.isLoading) return 'loader'
  return props.item.isOpen ? 'angle-down' : 'angle-right'
})

const descendantLabel = computed(() =>
  props.labels.pagesIncomplete(props.item.incompleteDescendantCount),
)

const hasCounter = computed(() => props.item.incompleteDescendantCount > 0 && !props.item.isOpen)

// A page without empty fields of its own only leads to its children.
const isSelectable = computed(() => props.item.missingLanguages.length > 0)
const isSelected = computed(() => props.selectedIds.has(props.item.id))

// Mirrors Kirby's own collections.
function onFolderClick() {
  if (!props.isSelecting) emit('navigate', props.item.link)
  else if (isSelectable.value) emit('select', props.item)
}

function onLanguageClick(languageCode: string) {
  if (props.isSelecting) emit('select', props.item)
  else emit('navigate', `${props.item.link}?language=${languageCode}`)
}
</script>

<template>
  <li :aria-expanded="item.isOpen">
    <p
      class="k-tree-branch kct-mb-0 kct-bg-transparent kct-pe-[2px] hover:kct-bg-transparent"
      :class="
        level > 0 &&
        'kct-border-x-0 kct-border-b-0 kct-border-t kct-border-solid kct-border-[color:var(--color-border-dimmed)]'
      "
      :style="{ '--tree-level': level }"
      :data-selected="isSelecting && isSelected"
    >
      <button
        class="k-tree-toggle"
        :disabled="!item.hasChildren"
        type="button"
        @click="emit('toggle', item)"
      >
        <k-icon :type="arrowIcon" />
      </button>

      <button class="k-tree-folder" type="button" @click="onFolderClick">
        <k-icon-frame :icon="item.icon ?? 'page'" />
        <span class="k-tree-folder-label">{{ item.label }}</span>
        <span
          v-if="hasCounter"
          class="k-button-badge kct-static kct-transform-none kct-shadow-none"
          data-theme="passive"
          :title="descendantLabel"
          :aria-label="descendantLabel"
        >
          {{ item.incompleteDescendantCount }}
        </span>
      </button>

      <span
        v-if="item.missingLanguages.length > 0"
        class="kct-flex kct-shrink-0 kct-items-center kct-gap-[2px]"
      >
        <k-tag
          v-for="lang in item.missingLanguages"
          :key="lang.code"
          :text="lang.code.toUpperCase()"
          theme="light"
          @click.stop="onLanguageClick(lang.code)"
        />
      </span>

      <label v-if="isSelecting" class="k-item-options-checkbox">
        <input
          type="checkbox"
          :checked="isSelected"
          :disabled="!isSelectable"
          :aria-label="item.label"
          @change="emit('select', item)"
        />
      </label>
    </p>

    <ul v-if="item.hasChildren && item.isOpen && item.children" class="k-tree">
      <TranslationTreeNode
        v-for="child in item.children"
        :key="child.id"
        :item="child"
        :level="level + 1"
        :labels="labels"
        :is-selecting="isSelecting"
        :selected-ids="selectedIds"
        @toggle="emit('toggle', $event)"
        @navigate="emit('navigate', $event)"
        @select="emit('select', $event)"
      />
    </ul>
  </li>
</template>
