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
     * @return array<string, Page|File>
     */
    public static function models(ModelWithContent $host): array
    {
        return array_filter(
            self::namedModels($host),
            self::isAvailable(...),
            ARRAY_FILTER_USE_KEY
        );
    }

    /**
     * Returns the models the host's cascade names, whatever the user may do
     * with them: a query reaches models regardless of permissions.
     *
     * @return array<string, Page|File> Keyed by Panel API path
     */
    public static function namedModels(ModelWithContent $host): array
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

                if ($path !== $hostPath) {
                    $models[$path] = $candidate;
                }
            }
        }

        return $models;
    }

    /**
     * Checks that Kirby's API resolves the path for the user, as it has to when
     * the Panel loads and saves the model. Resolving rules out more than the
     * model's own `access` option, such as a file of a page the user cannot
     * access.
     */
    public static function isAvailable(string $path): bool
    {
        try {
            return Find::parent($path)->guards()->isAvailable('update');
        } catch (NotFoundException) {
            return false;
        }
    }
}
