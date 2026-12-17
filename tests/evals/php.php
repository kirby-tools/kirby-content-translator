<?php

/** Sends a full batch of 50 texts through `CopilotAIStrategy`: php tests/evals/php.php <provider> */

use JohannSchopplich\ContentTranslator\Translation\ExecutionOptions;
use JohannSchopplich\ContentTranslator\Translation\Strategies\CopilotAIStrategy;
use JohannSchopplich\ContentTranslator\Translation\TranslationLanguage;
use JohannSchopplich\ContentTranslator\Translation\TranslationUnit;
use JohannSchopplich\Copilot\AI\Client;
use JohannSchopplich\Copilot\AI\ProviderName;
use JohannSchopplich\Copilot\AI\Resolver;
use Kirby\Cms\App;

require __DIR__ . '/../bootstrap.php';

new App(['roots' => ['index' => sys_get_temp_dir() . '/kct-eval']]);
$provider = ProviderName::from($argv[1]);
$env = file_get_contents(__DIR__ . '/../../../kirby-copilot/.env');
preg_match('/^' . strtoupper($argv[1]) . '_API_KEY=["\']?([^"\'\n]+)/m', $env, $match);

$corpus = json_decode(file_get_contents(__DIR__ . '/../tmp/evals/corpus.json'), true);
$units = array_slice(
    array_map(
        static fn (array $unit): TranslationUnit => new TranslationUnit($unit[1], $unit[0]),
        [...$corpus['markup']['runs'][0], ...$corpus['coffee']['runs'][0], ...$corpus['b2b']['runs'][0]],
    ),
    0,
    50,
);

$strategy = new CopilotAIStrategy(new Client(new Resolver($provider, [$argv[1] => ['apiKey' => $match[1]]])));

foreach ([1, 2] as $run) {
    $start = microtime(true);

    try {
        $texts = $strategy->execute($units, new ExecutionOptions(
            targetLanguage: new TranslationLanguage('de', 'Deutsch', 'de_CH.utf-8'),
            sourceLanguage: new TranslationLanguage('en', 'English', 'en_US.utf-8'),
        ));
        $missing = count(array_filter($texts, is_null(...)));
        $eszett = count(array_filter($texts, static fn (string|null $text): bool => str_contains($text ?? '', 'ß')));
        printf("%s %d: %d texts, %d missing, %d with ß, %.1f s | %s | %s\n", $argv[1], $run, count($texts), $missing, $eszett, microtime(true) - $start, $texts[10], $texts[49]);
    } catch (Throwable $error) {
        printf("%s %d: %s\n", $argv[1], $run, substr($error->getMessage(), 0, 300));
    }
}
