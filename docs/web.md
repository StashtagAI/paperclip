# Web app (HAN-15)

The web app is this same codebase. Phones capture; on a browser 1024 px or wider, Home becomes a desktop layout for
browsing and organizing (`src/components/library/`): Kinds > Categories > Lists sidebar, a table of saves with search,
multi-select, bulk move/delete, drag a save onto a list, and a detail pane. Drag and drop and keyboard shortcuts are
web-only (`*.web.ts(x)`). Narrower browsers get the phone layout.

Moves go through the `move_items` RPC (HAN-124), as on the phone: a save can only move to a list of its own kind, a
save the target list already has (by name) is merged into that copy, and lists and categories a move empties are
deleted.

Shortcuts: `/` or `Cmd/Ctrl+K` search, `j`/`k` or arrows to move, `x` or space to select, `Cmd/Ctrl+A` select all,
Shift-click for a range, `m` move to, `Delete`/`Backspace` delete, `Esc` clear.

## Hosting

Expo Hosting, deployed by Expo Workflows (`.eas/workflows/`):

- `deploy-web.yml`: every push to `main` deploys to production with the `production` EAS environment variables.
- `pr-preview-web.yml`: every PR gets its own preview URL with the `preview` environment variables, posted as a PR
  comment.

These need the GitHub repo connected to the EAS project (expo.dev > project > Project settings > GitHub) and
`EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_ANON_KEY` set in both environments. By hand:

```bash
npx expo export --platform web            # outputs dist/, one pre-rendered HTML page per route
npx eas-cli@latest deploy                 # preview URL
npx eas-cli@latest deploy --prod          # production
```

Production is served at the project's `expo.app` address. To serve it at `app.stashtag.ai` instead, add the custom
domain in expo.dev > project > Hosting settings (a paid-plan feature) and put the DNS records it shows on
`stashtag.ai`.

Supabase only sends email links (magic link, sign-up confirmation, password reset) and Google/Apple sign-in back to
addresses on its allow list: add each web address, with `/**`, under Authentication > URL Configuration > Redirect
URLs. Email + password sign-in works without it.
