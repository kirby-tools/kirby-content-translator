<?php

declare(strict_types = 1);

use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class ModelFieldsRouteTest extends ApiRouteTestCase
{
    #[Test]
    public function returns_the_fields_of_the_blueprint_of_a_page(): void
    {
        $app = self::bootApp([
            'request' => ['query' => ['path' => 'pages/about']],
            'blueprints' => [
                'pages/default' => ['fields' => ['text' => ['type' => 'text']]]
            ],
            'site' => ['children' => [['slug' => 'about']]]
        ]);

        $response = $this->callRoute($app, '__content-translator__/model-fields');

        $this->assertSame(['text'], array_keys($response));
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

        $response = $this->callRoute($app, '__content-translator__/model-fields');

        $this->assertSame(['biography'], array_keys($response));
    }
}
