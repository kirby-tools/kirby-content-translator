<?php

declare(strict_types = 1);

namespace JohannSchopplich\ContentTranslator;

use Kirby\Cms\File;
use Kirby\Cms\Find;
use Kirby\Cms\ModelWithContent;
use Kirby\Cms\Page;
use Kirby\Exception\NotFoundException;

final class Cascade
{
    /**
     * @return array<string, ModelWithContent>
     */
    public static function models(ModelWithContent $host): array
    {
        $hostPath = BatchTranslation::path($host);
        $models = [];

        foreach (TranslatorConfig::forModel($host)->cascade as $query) {
            $result = $host->query($query);
            $candidates = match (true) {
                $result instanceof ModelWithContent => [$result],
                is_iterable($result) => $result,
                default => []
            };

            foreach ($candidates as $candidate) {
                if (!$candidate instanceof Page && !$candidate instanceof File) {
                    continue;
                }

                $path = BatchTranslation::path($candidate);

                if ($path === $hostPath) {
                    continue;
                }

                // A query reaches models regardless of the user's permissions.
                if (!self::isReachable($path) || !$candidate->guards()->isAvailable('update')) {
                    continue;
                }

                $models[$path] = $candidate;
            }
        }

        return $models;
    }

    /**
     * Checks that Kirby's API resolves the path for the user, as it has to when
     * the Panel loads and saves the model. That rules out more than the model's
     * own `access` option, such as a file of a page the user cannot access.
     */
    private static function isReachable(string $path): bool
    {
        try {
            Find::parent($path);
            return true;
        } catch (NotFoundException) {
            return false;
        }
    }
}
