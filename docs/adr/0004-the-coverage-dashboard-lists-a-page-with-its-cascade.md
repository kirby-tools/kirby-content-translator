# The Coverage Dashboard Lists a Page With Its Cascade

The coverage dashboard listed every page on its own and left files out. A page built from module pages showed up as its modules, each to be selected separately, while the page itself could be complete and offer nothing to select. The fields of its files were neither counted nor reached.

The dashboard counts a page together with its cascade and lists it once. A run from the dashboard translates the missing fields of the page and of its cascade.

## Considered Options

- **Count the cascade with its host and still list each cascaded page.** One missing field then shows in two entries, and both count as an incomplete page.
- **Follow the cascade of a cascaded model.** A run from a view does not, so the rings would count fields that run leaves empty.

## Consequences

- A cascaded page is no entry of its own and cannot be selected apart from its host. With `cascade: page.children`, a page's subpages are translated through it. A user who may not list the host does not see its cascaded pages either.
- A model counts once, with the first host that names it in the order of the dashboard's pages. A page with a cascade of its own stays an entry when it comes before the host that names it.
- The tree is cached for all users, while the cascade depends on what a user may update. Each request adds to a host's missing languages only those of the cascaded models its user may update. The language totals stay those of all users, so they can count a host whose only missing fields lie in models the user may not update.
- The files of users are left out. Their Panel path depends on who is logged in, which a tree cached for all users cannot hold, so they are reached from a view only.
- The site is no page of the tree, so it hosts no cascade there: the pages its cascade names stay entries of their own, and the files it names are reached from its view only, unless a page's cascade names them too.
