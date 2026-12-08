<?php

use JohannSchopplich\ContentTranslator\TranslationCoverage;
use Kirby\Cms\App;
use Kirby\Cms\Event;
use Kirby\Cms\File;
use Kirby\Cms\Page;
use Kirby\Uuid\ModelUuid;

$forgetCoverage = function (Event $event) {
    if ($event->action() === 'render') {
        return;
    }

    $cache = App::instance()->cache('johannschopplich.content-translator');
    $cache->remove(TranslationCoverage::TREE_INDEX_CACHE_KEY);

    foreach ($event->arguments() as $argument) {
        if ($argument instanceof Page || $argument instanceof File) {
            if ($uuid = ModelUuid::retrieveId($argument)) {
                $cache->remove(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . $uuid);
            }
            $cache->remove(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . $argument->id());
        }
    }
};

return [
    'page.*:after' => $forgetCoverage,
    'file.*:after' => $forgetCoverage,
    'site.update:after' => function () {
        App::instance()->cache('johannschopplich.content-translator')->remove(TranslationCoverage::TREE_INDEX_CACHE_KEY);
    },
    'language.*:after' => function () {
        App::instance()->cache('johannschopplich.content-translator')->flush();
    },
];
