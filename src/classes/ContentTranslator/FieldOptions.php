<?php

declare(strict_types = 1);

namespace JohannSchopplich\ContentTranslator;

use Kirby\Blueprint\Blueprint;
use Kirby\Cms\Fieldsets;

/**
 * Kirby exports only the props a field class declares, so the
 * `content-translator` option of a field comes from its blueprint definition.
 *
 * @internal
 */
final class FieldOptions
{
    public const OPTION_NAME = 'content-translator';

    /**
     * @param array<string, array<string, mixed>> $fields Exported props keyed by lowercased name
     * @param array<string|int, mixed> $definitions
     * @return array<string, array<string, mixed>>
     */
    public static function merge(array $fields, array $definitions): array
    {
        foreach (Blueprint::fieldsProps($definitions) as $name => $definition) {
            $name = strtolower((string)$name);

            if (!isset($fields[$name])) {
                continue;
            }

            if (($definition[self::OPTION_NAME] ?? null) === false) {
                $fields[$name][self::OPTION_NAME] = false;
                continue;
            }

            if (is_array($fields[$name]['fields'] ?? null) && is_array($definition['fields'] ?? null)) {
                $fields[$name]['fields'] = self::merge($fields[$name]['fields'], $definition['fields']);
            }

            if (!is_array($fields[$name]['fieldsets'] ?? null)) {
                continue;
            }

            foreach (Fieldsets::factory($definition['fieldsets'] ?? null) as $fieldset) {
                $type = $fieldset->type();

                foreach ($fieldset->tabs() as $tabName => $tab) {
                    $tabFields = $fields[$name]['fieldsets'][$type]['tabs'][$tabName]['fields'] ?? null;

                    if (is_array($tabFields)) {
                        $fields[$name]['fieldsets'][$type]['tabs'][$tabName]['fields'] = self::merge($tabFields, $tab['fields']);
                    }
                }
            }
        }

        return $fields;
    }
}
