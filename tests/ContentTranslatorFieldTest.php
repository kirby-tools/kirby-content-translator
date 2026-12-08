<?php

declare(strict_types = 1);

use Kirby\Cms\App;
use Kirby\Form\Field;
use Kirby\Form\Form;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class ContentTranslatorFieldTest extends ApiRouteTestCase
{
    #[Test]
    public function toArray_exports_the_license_status(): void
    {
        $props = $this->formField($this->appWithField())->toArray();

        $this->assertSame('inactive', $props['licenseStatus']);
    }

    #[Test]
    public function label_falls_back_to_the_plugin_translation_unless_the_blueprint_sets_one(): void
    {
        $this->assertSame('Content Translator', $this->formField($this->appWithField())->label());
        $this->assertSame('Translate', $this->formField($this->appWithField(['label' => 'Translate']))->label());
    }

    private function appWithField(array $field = []): App
    {
        return self::bootApp([
            'blueprints' => [
                'pages/article' => [
                    'title' => 'Article',
                    'fields' => [
                        'translator' => ['type' => 'content-translator', ...$field]
                    ]
                ]
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'test',
                        'template' => 'article'
                    ]
                ]
            ]
        ]);
    }

    private function formField(App $app): Field
    {
        return Form::for($app->page('test'))->field('translator');
    }
}
