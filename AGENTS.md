# Kirby Content Translator

Commercial Kirby CMS plugin for translating content between a site's languages, through DeepL, AI by way of Kirby Copilot, or a custom strategy.

Use the terms from `GLOSSARY.md`. Decisions are in `docs/adr/`.

## Commands

```bash
composer test
composer csfix         # lives in tools/phpcs/vendor/bin/, not vendor/bin/
pnpm run test --run
pnpm run test:types
pnpm run lint
pnpm run build         # only the release commits index.js and index.css
```

## Conventions

- `__PLAYGROUND__` is a build-time constant defined in `kirbyup.config.js`.
- `src/panel/site.ts` feeds kirby.tools' Panel mocks.
- `playground/site/plugins/kirby-copilot` is a symlink to the sibling copilot checkout, for developing the two together.
