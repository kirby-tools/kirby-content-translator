# The Plugin Replaces Kirby's Languages View for the Coverage Dashboard

Kirby's languages view takes view buttons from plugins, but no content. A plugin can only replace the view, and the Panel keeps plugin components by name, so the last plugin to register one wins. We replace `k-languages-view` with a component that extends it, calls its render, and appends the coverage dashboard below the languages. Sites get the dashboard without any setup.

## Considered Options

- **A copy of the view's template**, as the Kirby 6 port first had it. It drifts with every Kirby release.
- **`before` and `after` slots in the view** (getkirby/kirby#8704). Kirby closed it on 2026-12-20: a plugin would still replace the view, so the slots spare only the render patch.
- **A view button that opens the dashboard in a drawer**, as Kirby suggests. A site has to list the button in `panel.viewButtons.languages`, `create` included, and the rings, tree, and page selection open only on click and in a drawer's width.
- **An area of its own.** It adds a menu entry and separates the dashboard from the languages it measures.

## Consequences

- A Kirby release whose view no longer renders a default slot at its root drops the dashboard, with a warning only in local development.
- Once Kirby lets plugins add components to its views (feedback.getkirby.com/769), the dashboard moves there.
