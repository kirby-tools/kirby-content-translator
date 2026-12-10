<?php

declare(strict_types = 1);

use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class ModelRouteTest extends ApiRouteTestCase
{
    #[Test]
    public function returns_the_fields_and_the_options_of_the_model_blueprint(): void
    {
        $app = self::bootApp([
            'request' => ['query' => ['path' => 'pages/about']],
            'languages' => [
                ['code' => 'en', 'name' => 'English', 'default' => true],
                ['code' => 'de', 'name' => 'Deutsch']
            ],
            'blueprints' => [
                'pages/default' => [
                    'buttons' => ['content-translator' => ['slug' => true, 'cascade' => 'page.files']],
                    'fields' => ['text' => ['type' => 'text']]
                ]
            ],
            'site' => ['children' => [['slug' => 'about']]]
        ]);

        $response = $this->callRoute($app, '__content-translator__/model');

        $this->assertSame(['text'], array_keys($response['fields']));
        $this->assertTrue($response['options']['slug']);
        $this->assertTrue($response['options']['hasCascade']);
    }

    #[Test]
    public function returns_the_fields_of_the_blueprint_of_a_user(): void
    {
        $app = self::bootApp([
            'request' => ['query' => ['path' => 'users/editor']],
            'blueprints' => [
                'users/editor' => ['fields' => ['biography' => ['type' => 'textarea']]]
            ],
            'roles' => [['name' => 'editor']],
            'users' => [['id' => 'editor', 'email' => 'editor@example.com', 'role' => 'editor']]
        ]);

        $response = $this->callRoute($app, '__content-translator__/model');

        $this->assertSame(['biography'], array_keys($response['fields']));
    }
}
