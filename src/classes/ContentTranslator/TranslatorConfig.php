<?php

declare(strict_types = 1);

namespace JohannSchopplich\ContentTranslator;

use Kirby\Cms\App;
use Kirby\Cms\ModelWithContent;
use Kirby\Toolkit\A;

final readonly class TranslatorConfig
{
    private const BLUEPRINT_NAME = 'content-translator';

    public const DEFAULT_FIELD_TYPES = [
        'blocks',
        'entries',
        'layout',
        'list',
        'object',
        'structure',
        'tags',
        'text',
        'textarea',
        'writer',
        // Community plugins
        'markdown',
        'table'
    ];

    /**
     * @param list<string> $fieldTypes
     * @param list<string> $includeFields
     * @param list<string> $excludeFields
     * @param array<string, list<string>> $kirbyTags
     * @param list<string> $cascade
     */
    public function __construct(
        public array $fieldTypes,
        public array $includeFields,
        public array $excludeFields,
        public array $kirbyTags = [],
        public bool $import = true,
        public string|null $importFrom = null,
        public bool $batch = true,
        public bool $title = false,
        public bool $slug = false,
        public string|null $systemPrompt = null,
        public array $cascade = [],
    ) {
    }

    /**
     * Resolves the options of the model's own blueprint over the plugin
     * options.
     */
    public static function forModel(ModelWithContent $model): self
    {
        return self::fromOptions(self::blueprintOptions($model));
    }

    public static function fromOptions(array $options = []): self
    {
        $kirby = App::instance();
        $systemPrompt = trim((string)($options['systemPrompt'] ?? ''));

        return new self(
            fieldTypes: array_map('strtolower', $options['fieldTypes'] ?? $kirby->option('johannschopplich.content-translator.fieldTypes', self::DEFAULT_FIELD_TYPES)),
            includeFields: array_map('strtolower', $options['includeFields'] ?? $kirby->option('johannschopplich.content-translator.includeFields', [])),
            excludeFields: array_map('strtolower', $options['excludeFields'] ?? $kirby->option('johannschopplich.content-translator.excludeFields', [])),
            kirbyTags: array_change_key_case(
                $options['kirbyTags'] ?? $kirby->option('johannschopplich.content-translator.kirbyTags', []),
                CASE_LOWER,
            ),
            import: self::flag($options['import'] ?? $kirby->option('johannschopplich.content-translator.import'), true),
            importFrom: $options['importFrom'] ?? $kirby->option('johannschopplich.content-translator.importFrom'),
            batch: self::flag($options['batch'] ?? $kirby->option('johannschopplich.content-translator.batch'), true),
            title: self::flag($options['title'] ?? $kirby->option('johannschopplich.content-translator.title'), false),
            slug: self::flag($options['slug'] ?? $kirby->option('johannschopplich.content-translator.slug'), false),
            systemPrompt: $systemPrompt !== '' ? $systemPrompt : null,
            // Only ever read from a blueprint or the config, never from a
            // request: a Kirby query can call any method of the models it
            // reaches.
            cascade: array_values(array_filter(A::wrap($options['cascade'] ?? []), is_string(...))),
        );
    }

    /**
     * Returns the options for the Panel. The queries of the cascade stay on
     * the server.
     *
     * @return array<string, mixed>
     */
    public function toArray(): array
    {
        return [
            'import' => $this->import,
            'importFrom' => $this->importFrom,
            'batch' => $this->batch,
            'title' => $this->title,
            'slug' => $this->slug,
            'fieldTypes' => $this->fieldTypes,
            'includeFields' => $this->includeFields,
            'excludeFields' => $this->excludeFields,
            // An object even when empty, which JSON would turn into an array.
            'kirbyTags' => (object)$this->kirbyTags,
            'systemPrompt' => $this->systemPrompt,
            'hasCascade' => $this->cascade !== []
        ];
    }

    public function isEligibleField(string $key, array $props): bool
    {
        if (!in_array($props['type'], $this->fieldTypes, true)) {
            return false;
        }

        if ($this->includeFields !== [] && !in_array($key, $this->includeFields, true)) {
            return false;
        }

        if ($this->excludeFields !== [] && in_array($key, $this->excludeFields, true)) {
            return false;
        }

        if (($props['translate'] ?? true) === false) {
            return false;
        }

        return true;
    }

    /**
     * Reads the props of the blueprint's view button, or without a button
     * those of its `content-translator` field.
     *
     * Reads the raw props rather than rendering the button or building the
     * form, which would instantiate every field of the model.
     *
     * @return array<string, mixed>
     */
    private static function blueprintOptions(ModelWithContent $model): array
    {
        $blueprint = $model->blueprint();
        // Kirby falls back to this option for a blueprint without `buttons`,
        // and looks a button up in it that a blueprint names without props.
        $configButtons = App::instance()->option('panel.viewButtons.' . $model::CLASS_ALIAS);
        $configButtons = is_array($configButtons) ? $configButtons : [];
        $buttons = $blueprint->buttons() ?? $configButtons;

        $button = match (true) {
            !is_array($buttons) => null,
            array_key_exists(self::BLUEPRINT_NAME, $buttons) => $buttons[self::BLUEPRINT_NAME],
            in_array(self::BLUEPRINT_NAME, $buttons, true) => true,
            default => null
        };

        if ($button === true) {
            $button = $configButtons[self::BLUEPRINT_NAME] ?? [];
        }

        if (is_array($button)) {
            return $button;
        }

        foreach ($blueprint->fields() as $field) {
            if (($field['type'] ?? null) === self::BLUEPRINT_NAME) {
                return $field;
            }
        }

        return [];
    }

    private static function flag(mixed $value, bool $default): bool
    {
        return $value === null ? $default : filter_var($value, FILTER_VALIDATE_BOOLEAN);
    }
}
