export const THEME_PACKAGES_GUIDE = `# Additional browser libraries

Prefer the built-in React, React DOM, react-markdown, remark-gfm, @chatter/ui,
Three.js/Fiber/Drei, Framer Motion, GSAP and dnd-kit modules. Exact built-in versions
are in libraries.json. Do not install or override React, React DOM or the Chatter SDK.

get_theme_docs returns packages.builtins (the complete import list) and the current
packages.downloadsAllowed policy. Extra downloads are off by default. When disabled,
use the built-ins. If an extra package is necessary for the user's request, explain
that the user can enable Settings > Themes > Additional libraries. Already prepared
projects keep working when downloads are disabled. The setting does not remove caches.

The same preparation is shared by React widgets (get_widget_docs returns the policy too).

For a React/TSX project, add an ordinary package.json beside theme.json:

    {"private":true,"dependencies":{"date-fns":"4.1.0"}}

Use exact npm registry versions, not latest, ranges, aliases, URLs, git or file paths.
Import the declared package or a browser-compatible subpath in your components.
Chatter prepares dependencies before validation/preview/application, shares the host
React/SDK, and caches the browser bundle. Do not run npm, provide install commands,
add lifecycle scripts, or use a CDN. No native Node modules, Node APIs or package
build scripts are supported. CSS side-effect imports work if they do not load assets.
The running shell still has no direct network/filesystem access; use the SDK for data.

Chatter generates package-lock.json and saves it in the draft during its check.
Keep it with the project: it is included in saved snapshots and exported archives.
If you change dependencies, remove the old lock and check again to create a matching
one. Preparation failures include the npm/bundler error and do not apply the theme.
Limits: 24 direct packages, 400 KB lock file and 16 MB prepared browser bundle.
Downloads and preparation happen only for an uncached dependency/import/lock set;
they do not repeat on every mount or chat switch. Only the user applies the theme.
`;
