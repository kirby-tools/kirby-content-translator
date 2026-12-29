# A Field Opts Out of Translation in Its Own Blueprint

A field inside a block or a structure can hold a technical value – a CSS class, an HTML attribute – that a translation must leave alone and an editor still sets per language. Kirby's `translate: false` disables such a field in the secondary languages and drops its value from a structure row saved there (checked against 6.0.3), and `includeFields` and `excludeFields` reach top-level fields only.

A field at any depth sets `content-translator: false` in its blueprint, which makes it and every field nested in it a verbatim field. At the top level the option does not change whether the field is eligible. Unlike Kirby Copilot's `copilot`, the option takes only `false`, and only on a field; an entries field takes it itself, not on its `field`.

## Considered Options

- **`excludeFields` applied at every depth.** A name would then match in every block and structure of the model, so excluding the page's `text` would exclude the `text` of each block. Existing configurations would change their meaning, and an excluded field is not imported either.
- **A verbatim field that is not eligible at the top level.** The option would then mean one thing in a block and another on the page, where it would only repeat `excludeFields`.

## Consequences

- A missing verbatim field counts against the coverage. A batch translation writes the default language's value into it. A batch translation started from a view and a single-language translation of a cascade both overwrite a value the target language already has.
