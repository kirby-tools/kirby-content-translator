<?php

declare(strict_types = 1);

namespace KirbyTools\Utils;

use Kirby\Cms\ModelWithContent;
use Kirby\Form\Form;

final class FieldResolver
{
    public static function resolveModelFields(ModelWithContent $model): array
    {
        $fields = Form::for($model)->fields()->toProps();
        unset($fields['title'], $fields['slug']);

        return $fields;
    }
}
