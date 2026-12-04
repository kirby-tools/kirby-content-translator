<script setup lang="ts">
import type { PropType } from 'vue'
import type { CoverageLabels, TranslationLanguageCoverage, TranslationTreeEntry } from '../../types'
import { ref, watch } from 'vue'
import CoverageRing from './CoverageRing.vue'
import TranslationTree from './TranslationTree.vue'

const props = defineProps({
  languages: {
    type: Array as PropType<TranslationLanguageCoverage[]>,
    required: true,
  },
  tree: {
    type: Array as PropType<TranslationTreeEntry[]>,
    default: () => [],
  },
  labels: {
    type: Object as PropType<CoverageLabels>,
    required: true,
  },
  isTranslationAvailable: Boolean,
  isTranslating: Boolean,
})

const emit = defineEmits<{
  (event: 'toggle', item: TranslationTreeEntry): void
  (event: 'navigate', link: string): void
  (event: 'translate', items: TranslationTreeEntry[]): void
}>()

const isSelecting = ref(false)
const selectedIds = ref(new Set<string>())

// The selection ends with the run it started, which refreshes the tree.
watch(
  () => props.isTranslating,
  (isTranslating) => {
    if (!isTranslating) stopSelecting()
  },
)

function select(item: TranslationTreeEntry) {
  const ids = new Set(selectedIds.value)
  if (!ids.delete(item.id)) ids.add(item.id)
  selectedIds.value = ids
}

function translateSelected() {
  // In tree order, which the run and its report follow.
  emit(
    'translate',
    flattenTree(props.tree).filter((item) => selectedIds.value.has(item.id)),
  )
}

function stopSelecting() {
  isSelecting.value = false
  selectedIds.value = new Set()
}

function flattenTree(items: TranslationTreeEntry[]): TranslationTreeEntry[] {
  return items.flatMap((item) => [item, ...flattenTree(item.children ?? [])])
}
</script>

<template>
  <div class="k-content-translator-coverage">
    <k-section :headline="labels.title">
      <dl class="k-stats">
        <div
          v-for="language in languages"
          :key="language.code"
          class="k-stat kct-items-center"
          :data-theme="language.percentage >= 100 ? 'positive' : 'info'"
        >
          <dt class="k-stat-label">{{ language.name }}</dt>
          <dd
            class="k-stat-value kct-relative kct-mb-[var(--spacing-2)] kct-flex kct-items-center kct-justify-center"
          >
            <CoverageRing :value="language.percentage" />
            <span
              class="kct-[font-weight:var(--font-bold)] kct-absolute kct-text-[length:var(--text-lg)]"
            >
              {{ language.percentage }}%
            </span>
          </dd>
          <dd class="k-stat-info">
            {{
              language.incompletePageCount > 0
                ? labels.pagesIncomplete(language.incompletePageCount)
                : labels.allTranslated
            }}
          </dd>
        </div>
      </dl>
    </k-section>

    <k-section v-if="tree.length > 0" :headline="labels.pagesToTranslate">
      <!-- Styled like the plugin's view button, which Kirby's small section buttons would hide. -->
      <template v-if="isTranslationAvailable" #options>
        <k-button-group v-if="isSelecting">
          <k-button
            icon="cancel"
            :text="labels.cancel"
            variant="filled"
            size="sm"
            responsive
            @click="stopSelecting()"
          />
          <k-button
            icon="content-translator-global"
            :text="`${labels.translate} (${selectedIds.size})`"
            theme="notice-icon"
            variant="filled"
            size="sm"
            responsive
            :disabled="selectedIds.size === 0 || isTranslating"
            @click="translateSelected()"
          />
        </k-button-group>
        <k-button
          v-else
          icon="content-translator-global"
          :text="labels.select"
          theme="notice-icon"
          variant="filled"
          size="sm"
          responsive
          @click="isSelecting = true"
        />
      </template>

      <TranslationTree
        :items="tree"
        :labels="labels"
        :is-selecting="isSelecting"
        :selected-ids="selectedIds"
        @toggle="emit('toggle', $event)"
        @navigate="emit('navigate', $event)"
        @select="select"
      />
    </k-section>
  </div>
</template>
