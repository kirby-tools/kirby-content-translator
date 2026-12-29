<?php

declare(strict_types = 1);

namespace JohannSchopplich\ContentTranslator\Translation;

use Closure;
use JohannSchopplich\ContentTranslator\FieldOptions;
use JohannSchopplich\ContentTranslator\KirbyText;
use JohannSchopplich\ContentTranslator\TranslatorConfig;
use Kirby\Data\Data;
use Kirby\Exception\LogicException;
use Kirby\Toolkit\A;
use Kirby\Toolkit\Str;
use Throwable;

/**
 * Walker over a content array, emitting translatable units plus
 * post-translation finalizers.
 *
 * Emits every unit that holds content, including ones a provider would only
 * corrupt – `Translator::translateUnits` makes that call once, downstream,
 * where it also sees the units this class fans out of a KirbyText.
 *
 * Closures capture `&$node` – callers must keep the same array reference
 * live between `collect()` and `writeBack` invocations.
 *
 * @internal
 */
final class Collector
{
    /**
     * @var list<CollectedTranslation>
     */
    private array $translations = [];

    /**
     * @var list<Closure(): void>
     */
    private array $finalizers = [];

    /**
     * @param array<string, array<string, mixed>> $fields
     */
    public function __construct(
        private readonly array $fields,
        private readonly TranslatorConfig $config,
    ) {
    }

    /**
     * @param array<string, mixed> $node
     */
    public function collect(array &$node): CollectorResult
    {
        $this->translations = [];
        $this->finalizers = [];

        $fields = $this->fields;

        if ($this->config->includeFields !== [] || $this->config->excludeFields !== []) {
            $fields = array_filter(
                $fields,
                function (string $fieldName): bool {
                    if ($this->config->includeFields !== [] && !in_array($fieldName, $this->config->includeFields, true)) {
                        return false;
                    }
                    if (in_array($fieldName, $this->config->excludeFields, true)) {
                        return false;
                    }
                    return true;
                },
                ARRAY_FILTER_USE_KEY,
            );
        }

        $this->collectFromObject($node, $fields);

        return new CollectorResult(
            translations: $this->translations,
            finalizers: $this->finalizers,
        );
    }

    /**
     * @param array<string, mixed> $node
     * @param array<string, array<string, mixed>> $fields
     */
    private function collectFromObject(array &$node, array $fields, string|null $parentFieldKey = null): void
    {
        foreach ($node as $fieldName => $value) {
            if ($value === null || $value === '' || $value === []) {
                continue;
            }
            if (!isset($fields[$fieldName])) {
                continue;
            }
            if (($fields[$fieldName]['translate'] ?? true) === false) {
                continue;
            }
            if (self::isVerbatimField($fields[$fieldName])) {
                continue;
            }
            if (!in_array($fields[$fieldName]['type'], $this->config->fieldTypes, true)) {
                continue;
            }

            $this->collectFromField($node, $fieldName, $value, $fields[$fieldName], $parentFieldKey);
        }
    }

    /**
     * A tags field that accepts only its options stores their values, which a
     * translation would no longer match.
     *
     * @param array<string, mixed> $field
     */
    private static function isVerbatimField(array $field): bool
    {
        return ($field[FieldOptions::OPTION_NAME] ?? null) === false ||
            ($field['type'] === 'tags' && ($field['accept'] ?? null) === 'options');
    }

    /**
     * @param array<int|string, mixed> $node
     * @param array<string, mixed> $field
     */
    private function collectFromField(array &$node, int|string $key, mixed $value, array $field, string|null $parentFieldKey = null): void
    {
        $fieldType = $field['type'];
        $fieldKey = $parentFieldKey !== null ? $parentFieldKey . '.' . $key : $key;

        if (in_array($fieldType, ['list', 'text', 'writer'], true)) {
            $text = (string)$value;
            if ($text === '') {
                return;
            }

            $this->translations[] = new CollectedTranslation(
                unit: new TranslationUnit(
                    text: $text,
                    fieldKey: $fieldKey,
                ),
                writeBack: function (string $translation) use (&$node, $key): void {
                    $node[$key] = $translation;
                },
            );

            return;
        }

        if (in_array($fieldType, ['textarea', 'markdown'], true)) {
            $text = (string)$value;
            if ($text === '') {
                return;
            }

            ['unitTexts' => $unitTexts, 'restore' => $restore] = KirbyText::split($text, $this->config->kirbyTags);
            $translatedUnitTexts = array_fill(0, count($unitTexts), '');

            foreach ($unitTexts as $unitIndex => $unitText) {
                $this->translations[] = new CollectedTranslation(
                    unit: new TranslationUnit(
                        text: $unitText,
                        fieldKey: $fieldKey,
                    ),
                    writeBack: function (string $translation) use (&$translatedUnitTexts, $unitIndex): void {
                        $translatedUnitTexts[$unitIndex] = $translation;
                    },
                );
            }

            $this->finalizers[] = function () use (&$node, $key, $restore, &$translatedUnitTexts): void {
                $node[$key] = $restore($translatedUnitTexts);
            };

            return;
        }

        if ($fieldType === 'tags') {
            // Content files store tags comma-joined.
            if (!is_string($value) || $value === '') {
                return;
            }

            $items = Str::split($value, ',');
            if ($items === []) {
                return;
            }

            $this->translations[] = new CollectedTranslation(
                unit: new TranslationUnit(
                    text: implode(' | ', $items),
                    fieldKey: $fieldKey,
                ),
                writeBack: function (string $translation) use (&$node, $key): void {
                    $node[$key] = implode(', ', array_map('trim', explode('|', $translation)));
                },
            );

            return;
        }

        if ($fieldType === 'table') {
            $shouldReencode = is_string($value);
            if ($shouldReencode) {
                $decodedValue = self::decodeYaml($value);
                if ($decodedValue === null) {
                    return;
                }
                $node[$key] = $decodedValue;
            }
            if (!is_array($node[$key])) {
                return;
            }

            foreach ($node[$key] as $rowIndex => $row) {
                if (!is_array($row)) {
                    continue;
                }
                foreach ($row as $cellIndex => $cell) {
                    if (!is_string($cell) || trim($cell) === '') {
                        continue;
                    }
                    $this->translations[] = new CollectedTranslation(
                        unit: new TranslationUnit(
                            text: $cell,
                            fieldKey: $fieldKey . '[' . $rowIndex . '][' . $cellIndex . ']',
                        ),
                        writeBack: function (string $translation) use (&$node, $key, $rowIndex, $cellIndex): void {
                            $node[$key][$rowIndex][$cellIndex] = $translation;
                        },
                    );
                }
            }

            if ($shouldReencode) {
                $this->queueEncode($node, $key, 'yaml');
            }

            return;
        }

        if ($fieldType === 'entries') {
            $entryField = $field['field'];
            if (!in_array($entryField['type'], $this->config->fieldTypes, true)) {
                return;
            }

            $shouldReencode = is_string($value);
            if ($shouldReencode) {
                $decodedValue = self::decodeYaml($value);
                if ($decodedValue === null) {
                    return;
                }
                $node[$key] = $decodedValue;
            }
            if (!is_array($node[$key])) {
                return;
            }

            foreach ($node[$key] as $entryIndex => $entry) {
                if (is_string($entry)) {
                    $this->collectFromField($node[$key], $entryIndex, $entry, $entryField, $fieldKey);
                }
            }

            if ($shouldReencode) {
                $this->queueEncode($node, $key, 'yaml');
            }

            return;
        }

        if ($fieldType === 'structure') {
            $shouldReencode = is_string($value);
            if ($shouldReencode) {
                $decodedValue = self::decodeYaml($value);
                if ($decodedValue === null) {
                    return;
                }
                $node[$key] = $decodedValue;
            }
            if (!is_array($node[$key])) {
                return;
            }

            foreach ($node[$key] as &$item) {
                if (!is_array($item)) {
                    continue;
                }
                $this->collectFromObject($item, $field['fields'] ?? [], $fieldKey);
            }

            unset($item);

            if ($shouldReencode) {
                $this->queueEncode($node, $key, 'yaml');
            }

            return;
        }

        if ($fieldType === 'object') {
            $shouldReencode = is_string($value);
            if ($shouldReencode) {
                $decodedValue = self::decodeYaml($value);
                if ($decodedValue === null) {
                    return;
                }
                $node[$key] = $decodedValue;
            }
            if (!is_array($node[$key]) || !A::isAssociative($node[$key])) {
                return;
            }

            $this->collectFromObject($node[$key], $field['fields'] ?? [], $fieldKey);

            if ($shouldReencode) {
                $this->queueEncode($node, $key, 'yaml');
            }

            return;
        }

        if ($fieldType === 'blocks') {
            $shouldReencode = is_string($value);
            if ($shouldReencode) {
                $node[$key] = self::decodeJson($value, $fieldType, $fieldKey);
            }
            if (!is_array($node[$key])) {
                return;
            }

            $fieldsets = $field['fieldsets'] ?? [];

            foreach ($node[$key] as &$block) {
                if (!self::isBlockTranslatable($block)) {
                    continue;
                }
                if (!isset($fieldsets[$block['type']])) {
                    continue;
                }
                $blockFields = self::flattenTabFields($fieldsets, $block);
                $this->collectFromObject($block['content'], $blockFields, $fieldKey);
            }

            unset($block);

            if ($shouldReencode) {
                $this->queueEncode($node, $key, 'json');
            }

            return;
        }

        if ($fieldType === 'layout') {
            $shouldReencode = is_string($value);
            if ($shouldReencode) {
                $node[$key] = self::decodeJson($value, $fieldType, $fieldKey);
            }
            if (!is_array($node[$key])) {
                return;
            }

            $fieldsets = $field['fieldsets'] ?? [];
            foreach (array_keys($node[$key]) as $layoutIndex) {
                foreach (array_keys($node[$key][$layoutIndex]['columns'] ?? []) as $columnIndex) {
                    foreach (array_keys($node[$key][$layoutIndex]['columns'][$columnIndex]['blocks'] ?? []) as $blockIndex) {
                        $block = $node[$key][$layoutIndex]['columns'][$columnIndex]['blocks'][$blockIndex];
                        if (!self::isBlockTranslatable($block)) {
                            continue;
                        }
                        if (!isset($fieldsets[$block['type']])) {
                            continue;
                        }
                        $blockFields = self::flattenTabFields($fieldsets, $block);
                        $this->collectFromObject(
                            $node[$key][$layoutIndex]['columns'][$columnIndex]['blocks'][$blockIndex]['content'],
                            $blockFields,
                            $fieldKey,
                        );
                    }
                }
            }

            if ($shouldReencode) {
                $this->queueEncode($node, $key, 'json');
            }
        }
    }

    // Kirby's default Symfony parser rejects some YAML that its Spyc handler accepts, such as a value starting with `@`.
    private static function decodeYaml(string $value): array|null
    {
        try {
            return Data::decode($value, 'yaml');
        } catch (Throwable) {
            return null;
        }
    }

    private static function decodeJson(string $value, string $fieldType, string $fieldKey): array
    {
        try {
            return Data::decode($value, 'json');
        } catch (Throwable $exception) {
            throw new LogicException('The ' . $fieldType . ' field "' . $fieldKey . '" holds no JSON', previous: $exception);
        }
    }

    /**
     * @param array<int|string, mixed> $node
     */
    private function queueEncode(array &$node, int|string $key, string $format): void
    {
        $this->finalizers[] = function () use (&$node, $key, $format): void {
            $node[$key] = Data::encode($node[$key], $format);
        };
    }

    private static function isBlockTranslatable(mixed $block): bool
    {
        return is_array($block) &&
            isset($block['content']) &&
            is_array($block['content']) &&
            A::isAssociative($block['content']) &&
            isset($block['id']) &&
            ($block['isHidden'] ?? false) !== true &&
            // Kirby's `code` block keeps its code in a `textarea` field.
            ($block['type'] ?? null) !== 'code';
    }

    /**
     * @param array<string, array<string, mixed>> $fieldsets
     * @param array<string, mixed> $block
     * @return array<string, array<string, mixed>>
     */
    private static function flattenTabFields(array $fieldsets, array $block): array
    {
        $blockFields = [];
        $tabs = $fieldsets[$block['type']]['tabs'] ?? [];

        foreach ($tabs as $tab) {
            $blockFields = array_merge($blockFields, $tab['fields'] ?? []);
        }

        return $blockFields;
    }

}
