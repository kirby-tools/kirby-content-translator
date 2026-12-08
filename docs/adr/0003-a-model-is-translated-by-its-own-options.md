# A Model Is Translated by the Options of Its Own Blueprint

Options used to belong to wherever a run started. A run from a view read the options of the view button or field it was started from. A cascaded model took its host's, except `includeFields` and `excludeFields`, which came from `config.php`, and the slug, which was never translated. The coverage dashboard and its rings read `config.php` alone. One module page was therefore translated by three sets of options, and the rings reported fields no run from its view would fill.

We resolve a model's options on the server from its own blueprint, over `config.php`. Every run and the coverage dashboard read them from there.

## Considered Options

- **The host's options for its cascade**, as shipped since v3.17.0. A module page is both part of a cascade and a page of its own in the dashboard, so the rings would count it by one set of options and a run would translate it by another.
- **The options of wherever the run starts**, with `config.php` for the dashboard. The dashboard then needs a `cascade` of its own in `config.php`, a second source for what the blueprint already says.

## Consequences

- A cascaded model no longer takes its host's `fieldTypes`, `kirbyTags`, `systemPrompt`, and `title`. It reads its own blueprint, where `slug` now applies to it too.
- A blueprint has one set of options: those of its field and of its view button together, the button's winning where both set one. Whichever of the two the view mounts no longer decides.
- The coverage dashboard has no cascade. Every page in its tree is a host of its own, and files, which coverage does not count, are reached from a view only.
