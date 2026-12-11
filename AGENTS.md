<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

# General Guidelines for working with Nx

- For navigating/exploring the workspace, invoke the `nx-workspace` skill first - it has patterns for querying projects, targets, and dependencies
- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- Prefix nx commands with the workspace's package manager (e.g., `pnpm nx build`, `npm exec nx test`) - avoids using globally installed CLI
- You have access to the Nx MCP server and its tools, use them to help the user
- For Nx plugin best practices, check `node_modules/@nx/<plugin>/PLUGIN.md`. Not all plugins have this file - proceed without it if unavailable.
- NEVER guess CLI flags - always check nx_docs or `--help` first when unsure

## Scaffolding & Generators

- For scaffolding tasks (creating apps, libs, project structure, setup), ALWAYS invoke the `nx-generate` skill FIRST before exploring or calling MCP tools

## When to use nx_docs

- USE for: advanced config options, unfamiliar flags, migration guides, plugin configuration, edge cases
- DON'T USE for: basic generator syntax (`nx g @nx/react:app`), standard commands, things you already know
- The `nx-generate` skill handles generator discovery internally - don't call nx_docs just to look up generator syntax

<!-- nx configuration end-->

# Project conventions

- Apps: `api` (NestJS 12 + Prisma 7), `public` (Angular 22 SSR, no login), `admin`, `customer` (Angular 22). See README.md.
- Use Node 24 (`.nvmrc`). Angular 22 refuses Node < 22.22.3.
- Backend: follow the `nestjs` skill (v12 APIs). Validate input with Zod schemas from `@all-in-one/shared/schemas` via `@Body({ schema })`.
- Frontend: follow `angular-developer` and `spartan` skills. Signals, `httpResource`, Signal Forms. Apps, applets and feature code use the wrapper components from `libs/shared/packages`, never `@spartan-ng/helm/*` directly (see "User directives").
- Shared schemas use `import * as z from 'zod/mini'` (named `{ z }` imports defeat tree-shaking in the browser).
- Applets: `libs/applets/<name>/{contracts,api,web}` (tags `scope:shared|api|web`, `type:applet|contracts`).
  `contracts` = Zod schemas, types, pure logic used by both sides; `api` = Nest module + seed function (the api app
  imports the module and `apps/api/src/seed.ts` calls the seed); `web` = exported routes, using only `@all-in-one/ui`
  and `@all-in-one/web/shared`. An applet never imports another applet or an app.
- Database: Prisma schema folder `libs/api/db/prisma/schema/` (`base.prisma` + `<applet>.prisma`; add back-relations on
  `User` in `base.prisma`). Then `pnpm nx run api-db:prisma-migrate --name=<change>`. Never edit applied migrations.
- Auth: global `AuthGuard` (cookie `aio_session`, JWT); mark open routes `@Public()`, restrict with `@Roles('ADMIN')`,
  read the user with `@CurrentUser()` (`@all-in-one/api/auth`). Frontend: `authGuard(role?)`, `guestGuard`,
  `authInterceptor`, `LoginPage` (route data `{ appName, allowRegister }`) from `@all-in-one/web/shared`.
- Angular gotchas seen here: never call `inject()` inside an `httpResource`/`computed` callback (use a field);
  `withComponentInputBinding()` sets unbound inputs to `undefined` (don't rely on input defaults in routed components);
  a `@for` variable shadows a component method of the same name.
- Scripted edits: Prettier reformats files, so `str.replace` patches can silently miss — assert the match or use the Edit tool.
- The api reads `API_PORT`, not `PORT`: Nx loads the root `.env` into every task, and `PORT` would leak into the Angular dev servers.
- Tags: `scope:api`, `scope:web`, `scope:shared`; `@nx/enforce-module-boundaries` blocks api <-> web imports.
- UI wrappers (`@all-in-one/ui`, `libs/shared/packages/ui`):
  - `src/lib/spartan/*` is GENERATED from spartan Helm directives by `node tools/scripts/generate-ui-wrappers.mjs`
    (re-run after adding spartan components). `AioX extends HlmX` (inherits inputs, host bindings, host
    directives; Angular does NOT inherit `providers`, so the generator copies them), selector `hlm…` → `aio…`
    (`<button aioBtn variant="outline">`, `<section aioCard>`). Inputs named after a Helm selector keep it
    (`aioTooltip` + `[hlmTooltip]="text"`).
  - `src/lib/components/*` are hand-written wrappers for Helm _components_ (checkbox, switch, native-select,
    spinner, field-error, toaster, accordion trigger/content), plus `aio-dialog` (dialog ↔ bottom drawer),
    `AioConfirm`, `aioToast`, `aio-bottom-nav`, `aio-app-shell`, `aio-icon` + `provideIcons`.
  - ESLint `no-restricted-imports` blocks `@spartan-ng/*` outside `libs/shared/spartan` and `libs/shared/packages`.
  - `libs/shared/packages/ui/package.json` and `libs/shared/spartan/package.json` declare `sideEffects` so
    unused wrappers are tree-shaken (subclasses are otherwise kept).
- Design system (Skeuo Next base): `design-system/all-in-one/MASTER.md`; tokens in
  `libs/shared/packages/ui/src/styles/theme.css`; material (pill/pillow buttons, inset inputs, card shadow) is in
  `libs/shared/packages/ui/src/lib/material.ts`: each `xMaterial(hlm: HlmX)` is called from the generated `AioX`
  constructor (the generator wires it by parameter type) and adds a later `classes()` source, which wins over Helm's
  classes while template classes still win over both. Hand-written wrappers pass material through Helm inputs
  (`aio-native-select` → `selectClass`). Style guide at admin `/design`. Each app's `styles.css` only imports the
  theme; apps load Inter + Vazirmatn through `project.json` styles. A CSS variable built from `var(--primary)` on
  `:root` resolves there, so applet accents don't reach it: put such gradients in the class itself.
- Applet accents: the applet root gets `applet-planner` / `applet-english` / `applet-health` (sets spartan `--primary`
  etc.). Dialogs/sheets are portalled to `<body>`, so pass the same class as `aio-dialog contentClass`. Duolingo-style
  chunky buttons: `aioBtn class="btn-3d"` (`btn-3d-quiet` for outline). Recolour one button by overriding `--primary`
  on it (`[--primary:var(--gem)]`); keep such class strings literal in source so Tailwind finds them.
- Translations (`@all-in-one/localization`): the message table is a lazy chunk (`loadMessages()`), kept out of the
  customer app's 1.2 MB initial budget. `provideAioLocale()` in each app config makes English and SSR wait for it;
  Persian renders at once. Server code calls `await loadMessages()` before `translateMessage`.
- Directional icons (arrows/chevrons) flip with the page: drawn for LTR → `class="rtl:-scale-x-100"`, drawn for
  RTL → `class="ltr:-scale-x-100"`.
- spartan `aioProgress`: `[value]` is a percentage (0–100); `max` is ignored by the indicator.
- Don't use `·` as a separator next to Persian digits (it reads as ۰); use the Persian comma `،`.
- Touch targets ≥ 44px; small round checkboxes get an invisible hit area (`after:absolute after:-inset-3`).
- Planner (TickTick parity): `libs/applets/planner/api` exports one service per area (lists, tasks, tags, habits,
  focus + countdowns, calendars); access goes through `PlannerAccess` (list membership). TickTick's limits live in
  `PLANNER_LIMITS` (contracts). Planner dates are Tehran calendar days. Calendar feeds are fetched with an SSRF guard.
- AI: `libs/api/ai` (`AiGateway`, per-user settings, SSRF guard; `AI_ALLOW_PRIVATE_URLS=true` only for trusted
  single-user servers). Tools live once in `apps/api/src/tools` (`ToolsService.register(sink)`); the MCP server
  (`apps/api/src/mcp`) and the in-app assistant (`apps/api/src/assistant`, web `web-assistant` in the customer header)
  both consume them. `assistant: false` keeps bulk-destructive or sharing tools out of the assistant.
- ChatGPT/Claude connection: `apps/api/src/mcp` (OAuth + personal tokens, tools from `apps/api/src/tools`,
  validated with the contracts schemas). Mounted on Express before the CSRF check. A new applet capability that
  ChatGPT should reach gets a tool there. Docs: `docs/chatgpt-mcp.md`.
- Production layout (`deploy/`, guide `deploy/README.fa.md`): one domain; `/` public SSR, `/app/` customer (PWA,
  `baseHref /app/`), `/admin/`, `/api/` + OAuth paths. Images come from `deploy/images.dockerfile` (not named
  `Dockerfile`: the `@nx/docker` plugin would infer a project from it). Servers listen on loopback (`API_HOST`, `HOST`).
  Releases are blue/green (`deploy/release.sh`): the new api/site start in the idle colour (a: 4321/4322, b: 4331/4332)
  next to the live one and the old colour stops only after the new one is healthy, so migrations run while the old
  release still serves: keep them additive (drop or rename a column the old release reads in a later release).
- Billing (`apps/api/src/billing`, schema `billing.prisma`): amounts are Rial (Zibal's unit), shown as Toman; plans are
  admin-managed in `/admin/billing` and nothing is seeded. Only a server-side Zibal verify of an owned order activates,
  once, under a per-account row lock (`activate`/`adjust`); manual changes always write a `billing_adjustments` row.
  `BillingService.isPaid(userId)` is the entitlement check. Customer page `/app/billing` is the gateway's return URL.
- Test accounts: create every new test account with an email on a reserved domain of RFC 2606/6761
  (`example.com|net|org`, or the `.test`, `.example`, `.invalid`, `.localhost` TLDs) or a QA campaign source
  (`qa`, `test`, `roadmap_check`). Reports leave out these and non-customer roles (`isReservedTestEmail`,
  `GROWTH_QA_SOURCES`); older or phone-only test accounts cannot be told apart.
- Before pushing: `pnpm nx format:check` and `pnpm nx run-many -t lint test build typecheck`.

# User directives (binding — given by the project owner)

Every instruction the owner gives is recorded here and must be followed in every session.
When the owner gives a new instruction, add it to this list in the same change.

## One source for Claude and ChatGPT/Codex (2026-11-07)

107. **The owner works on this project with both Claude (Claude Code) and ChatGPT (Codex); keep them in sync**
     (owner: «یکاری کن که همیشه هماهنگ باشین»). - `AGENTS.md` is the only instruction file. `CLAUDE.md` just imports it (`@AGENTS.md`); never write
     instructions into `CLAUDE.md` or keep a second copy anywhere. `node tools/scripts/check-agent-docs.mjs`
     (run in CI) fails if `CLAUDE.md` holds anything else or two directives share a number. - New directive = the next number after the highest one in this file (never reuse a number). When a new
     instruction changes an older one, add a short «superseded by N» note to the old one instead of deleting it. - Roadmap state lives only in `docs/roadmaps/` (index: `docs/roadmaps/README.md`). Before working, `git pull
origin master` and read the index and the roadmap; after work, update its status and evidence in the same
     commit, and keep its summary, checkpoint table and index row consistent with the items below them. - Both agents commit to `master` (directive 16) with a Conventional Commit message, so each sees the other's
     work in `git log`. Never leave finished work only in a local branch or chat.

## UI components (2026-10-29)

1. **Spartan only.** Every UI component used anywhere in the project must come from spartan/ui
   (Brain + Helm). Check spartan first (`pnpm nx g @spartan-ng/cli:info --json`, https://www.spartan.ng/components).
2. **No custom component without permission.** If spartan has no solution, ASK the owner before
   building a custom component. Never build one silently. Record each approval below under
   "Approved custom components".
3. **Spartan lives in `libs/shared/spartan`.** The copied Helm code (spartan CLI `componentsPath`) is there.
   Its Nx project must stay named `ui-helm`: the spartan `ui` generator looks it up by that name.
4. **Wrappers are mandatory.** All spartan components are wrapped by the project's own components in
   `libs/shared/packages`. Apps and applets import only the wrappers, never spartan directly.
5. **Glassmorphism.** The whole design is glass style (translucent surfaces, backdrop blur, soft borders).
   Implement it through spartan theming (CSS variables / Helm classes) and the wrappers.
6. **Mobile: floating bottom navigation.** On phone sizes every app shows a floating bottom navigation bar.
7. **Mobile: bottom sheets, never modals.** On phone sizes every notification, alert, dialog and
   confirmation is shown as a bottom sheet. Modals are not used on mobile.
8. **Use the `ui-ux-pro-max` skill** for design decisions (palette, typography, layout, UX rules).
9. **Use the `better-design` skill** (2026-10-30) for all UI/UX design, redesign and review work. The owner
   judged the first visual design "very bad"; redesign through better-design. The skill needs the Better
   Design MCP (`https://better-design.com/api/mcp`); if it is not connected, say so and do not claim its
   guidance was used. better-design takes precedence over generic design advice when both apply.

## Applets (2026-10-29)

9. **`libs/applets`** holds applets: self-contained features that work independently and can be
   embedded in any app/UI. An applet must not depend on a specific app.
10. Current applets:
    - **planner**
    - **english-learning**
    - **health**, made of many sub-areas:
      - _Fitness_: TRX, gym, walking, a specific sport, home workouts, and more.
      - _Nutrition_: evaluate each meal; ask whether the user follows a specific diet; offer diets
        the app knows for the user to pick; or have the app plan the user's meals and give the recipes.

## Decisions (2026-10-29)

12. **Language: Persian, RTL.** The whole UI is Persian (`lang="fa" dir="rtl"`, Vazirmatn font).
    English-learning content stays English where it is the subject being learned.
13. **Toasts:** short, transient toasts use spartan `sonner` (bottom position, above the bottom nav).
    Dialogs, alerts and confirmations on phones are bottom sheets (spartan drawer/sheet), never modals.
14. **Applets ship as MVP + backend:** auth first, then Prisma tables and api endpoints per applet.

## Design references (2026-10-30)

17. Each applet follows a reference product's UX and look (adapted to spartan + RTL + glass):
    - **planner → TickTick**: smart lists (today, tomorrow, next 7 days, all), quick-add on top, compact task
      rows with round priority-coloured checkboxes, overdue/today/completed sections, calm blue accent.
    - **english-learning → Duolingo**: bright green, chunky rounded "3D" buttons, big friendly cards, XP and
      streak flame up top, playful copy, celebration at the end of a session.
    - **health → Gordool (https://gordol.app)**: friendly Persian coach voice, daily stats at a glance
      (calories, macros, weekly training), quick "+" logging in two taps, streak "fire", step-by-step workouts.
      Each applet sets its own accent through spartan CSS variables on its root; the shared design system stays.

## Design system (2026-10-30)

18. **Base design system: Better Design "Skeuo Next"** (owner's choice). The owner asked to define the design
    system and colour palette first. Cool porcelain glass, glossy graphite pill buttons, aqua accent, 22px radius,
    pillow shadows; Inter (Latin) + Vazirmatn (Persian). It is adapted to glass, RTL and the applet accents
    above, and documented in `design-system/all-in-one/MASTER.md` (palette, contrast, type, shape, spacing).
    The living style guide is the admin page `/design`. New colours go into `theme.css` and MASTER.md together,
    with their contrast checked.

19. **Never edit spartan Helm code for design** (2026-10-30). The owner: "you should have changed the wrapper".
    `libs/shared/spartan` stays as the spartan CLI generates it; every visual customization (material, sizes, radius,
    shadows) goes into the wrappers in `libs/shared/packages` (see `material.ts`) or the theme variables.

## Recall port (2026-10-30)

20. **The English applet is Recall** (`github.com/mojtabanpe/flashcard`). Everything in that repo moves into the
    language part of this app, replacing the old english-learning model (CEFR decks + simple Leitner + "my words"):
    user decks and cards with SM-2 and Leitner leeches, study, AI card answers, reading texts (own and AI-written,
    rated), reader, practice (writing, listening, pronunciation), TTS/STT through the 9Router gateway. The old
    CEFR decks become starter decks the user can copy. No data import: users start from scratch.
21. **Recall's non-language parts come too:** the ChatGPT connection (MCP with OAuth and personal tokens), password
    reset by email, email verification at signup, and PWA install for the customer app.
22. **Domain: poshtetgarm.ir** (Recall's domain) serves this app.

## TickTick parity (2026-10-30)

23. **The planner gets every capability of TickTick's ChatGPT MCP** (https://help.ticktick.com/articles/7438129581631995904):
    task queries (search, by id, undone by preset range today/last24hour/last7day/tomorrow/next24hour/next7day,
    undone by date range ≤14 days, completed by date, multi-condition filter), lists with sections and folders,
    tasks (create, batch create, complete, checklist items, complete up to 20 in a list, update, batch update, move,
    trash), comments, assignment in shared lists with members, tags (create, rename, color, delete), habits with
    sections and check-ins (past 90 days), focus records (query ≤1 month, create, update without changing duration,
    delete), subscribed calendars (events ≤3 months) and countdowns. The same operations are exposed as tools on
    this app's ChatGPT MCP server.

## AI (2026-10-30)

24. **Superseded by 86/87 (managed AI only; settings live in the admin panel).** _Original:_ **Each user brings their own AI.** In the profile («حساب کاربری ← هوش مصنوعی») every user sets an
    OpenAI-compatible chat url (+ model, key), a text-to-speech url and a speech-to-text url. Without them the AI
    features are off for that user; there is no server-wide AI gateway. Keys are stored encrypted, never shown again.
25. **AI can do everything, everywhere.** Planner, health and English get AI features, and an in-app assistant
    acts on the user's data with the same tools as the ChatGPT MCP (e.g. "change today's lunch to X" → finds the
    meal, estimates its calories and updates it). Every new capability gets a tool so both can use it.

## Git (2026-10-30)

16. **Work and push on `master`.** Commit directly on `master` and push to `origin master`. Never create or
    push a separate branch unless the owner explicitly asks for one in that conversation. (This overrides the
    usual "branch first" habit.)
    **Commit locally and push only on the owner's word: see 124.**
    **For the Poshtetgarm team PR workflow, see 206.**

## Memory (2026-10-29)

11. Keep every owner instruction in project memory (this file, `AGENTS.md`; see 107). Do not drop or weaken existing
    ones.

## Approved custom components

- **LanguageSwitcher** (2026-11-02): shared Persian/English picker composed from the existing Spartan native-select wrapper for app headers, account settings and signed-out pages.

- **Repeated template compositions** (2026-11-02): shared field/error rendering, card and section headings, empty states, async buttons, skeleton lines/rows, metrics, navigation/catalog cards, native select fields, numeric Signal Forms fields and input-group submit actions in `libs/shared/packages/ui`, composed from existing Spartan wrappers under directive 67.

- **AppletHeader** (2026-11-02): shared title, subtitle and route navigation for all three applets, composed from Spartan button wrappers and icons in `libs/shared/packages/ui`.

- **PullRefresh** (2026-11-20): `aio-pull-refresh` in `libs/shared/packages/ui`, pull-to-refresh for the customer
  pages (directive 188), built from the `aio-icon` and `aio-spinner` wrappers in a glass circle; spartan has none.

- **BottomNav** (2026-10-29): floating bottom navigation for phone sizes, in `libs/shared/packages`,
  assembled from spartan pieces (`hlmBtn`, ng-icons) inside a glass container.

## Independent health coaching (2026-10-30)

26. Build our own health features, selecting useful ideas from reviewed fitness/nutrition MCPs. Do not depend on their platforms or APIs. Support home, TRX and gym routines, exercise instruction and alternatives, logged sets/progress, diet-aware meal plans and shopping lists. Exercise video links are optional and can be added later.

27. **Design review (2026-10-30):** Review and improve the current version (built by Claude and Codex) when needed; preserve its established design system and verify responsive behavior before changing visuals.

28. **Full redesign with Emil Kowalski (2026-10-30):** The owner rejected the previous UI and explicitly requested `npx skills@latest add emilkowalski/skills`. Use the installed `emil-design-eng` and relevant animation skills for a substantial app redesign. This supersedes the earlier instruction to preserve the Skeuo Next visual direction. Keep Persian RTL, Spartan wrappers, mobile bottom navigation and bottom-sheet behavior. Prefer calm surfaces, strong hierarchy and purposeful fast interactions over glossy/pillow styling.

29. **Persian variable font (2026-10-30):** Use Vazirmatn Variable as the primary font across the apps, with Persian digit glyphs everywhere in the UI. The full self-hosted official font supports weights 100–900; enable its `ss01` feature for display without rewriting numeric values in storage or APIs.

## Native WebView shells (2026-10-31)

30. Maintain an Android and macOS WebView shell for this repository in `/Users/mojtabanpe/Projects/personal/hybrid/Poshtetgarm`, following the existing shell in `/Users/mojtabanpe/Projects/personal/hybrid/Recall`. Use this project’s official Poshtetgarm logo for the native app icons; do not retain Recall branding. **Location superseded by 155: the shell lives in `native/poshtetgarm` in this repository.**

## PWA installation (2026-10-31)

31. Provide the customer app as an installable PWA, following the existing Recall implementation while retaining Poshtetgarm branding.

## Overlay scrolling (2026-10-31)

32. Dialogs and bottom sheets must stay within the viewport and scroll long content while keeping their title and actions accessible. Phones always use bottom sheets, including in landscape; never open a desktop modal on a phone.

## PWA notifications (2026-10-31)

33. Provide opt-in Web Push notifications for the customer PWA: per-device subscriptions,
    account settings with test/disable controls, and server-side planner reminders.

34. Habits support one or multiple reminder times, editable per habit, delivered through PWA Web Push on the habit's scheduled weekdays.

35. All app dates, including date selection controls, must use the Persian Solar Hijri (شمسی) calendar and Persian digits. Keep Gregorian ISO date values in storage and APIs; use the shared Spartan Jalali wrapper for date inputs. (In English mode dates are Gregorian: see 68 and 101.)

36. Use the `better-ui` skill when refining UI details, including the shared Persian calendar/date controls.

37. Provide an opt-in daily language-deck review notification with a configurable Tehran time. Send only when the user has non-suspended cards due for review; expose the setting to the assistant and ChatGPT tools too.

38. Deploy through GitHub CI/CD. Never transfer local project files, local configuration files, or locally built artifacts directly to production over SSH, SCP, or rsync.

39. Provide opt-in native push notifications for the Android and macOS WebView apps, using the same task, habit and language review reminders and account controls as the PWA.

## TRX exercise references (2026-10-31)

40. Use the five owner-supplied TRX PDFs (Core, Legs & Hips, Arms & Shoulders, Stretch, Chest and Back) as references for expanding the exercise library, including their exercise images and guidance. Display only the exercise illustration cropped from each page, never the complete English page; adapt the remaining instructions, repetitions and rest times into Persian guidance.

41. Fix and refine the planner task-detail sheet for phones: controls must stay within the viewport, long content must scroll with closing actions accessible, date/time controls must fit, and recurrence settings must have a clear, compact Persian layout.

42. In the nutrition meal plan, show both “replace” and “recipe” actions as matching, clearly visible Spartan buttons. Keep the meal text and actions in separate, readable areas on phones.

43. Provide AI assistance in the nutrition meal-replacement sheet using the user's configured AI. Keep meal selection clear and give the options comfortable bottom spacing and an accessible closing action on phones.

44. When a user has an active diet, hide the diet-recommendation section by default. Show other diets only when the user explicitly asks to browse or choose another diet.

45. Supply a macOS installer without native notifications when requested; keep the notification-enabled Android and future macOS variants available separately.

46. Publish both Android APK and macOS DMG installers in GitHub Releases so users can download them there, rather than relying only on temporary Actions artifacts.

47. When a planner task is marked done, show a short success notification inside the app after the save succeeds, using the shared Spartan Sonner toast.

48. In-app notifications must use the same Vazirmatn Variable font and Persian digit shaping as the rest of the app, including notification action buttons.

49. Habit reminder delete buttons must have their own clear space beside each time input, without overlap or inset positioning on phones.

50. Remove the visible “تکرارشونده” label beside tasks and use a recurrence icon distinct from a reload symbol, with an accessible label.

51. Planner navigation order is tasks, habits, calendar, focus, countdowns (swap the former calendar and habits positions).

52. The habit week strip must show the current calendar week from Saturday through Friday, with Saturday first on the right in RTL.

53. The health overview week strip must also show the current week from Saturday on the right through Friday on the left.

54. Keep health macro cards aligned and readable on phones: separate the icon from the label/value vertically and keep each numeric value with its gram unit on one line.

55. All bottom sheets must have shared bottom breathing room in addition to the device safe-area inset, including the assistant composer and sheets without footer actions. Apply this in the shared dialog wrapper.

56. Display large dashboard and health statistics with compact proportional Persian digits, avoiding the wide spacing of tabular numerals while retaining Vazirmatn and Persian digit shaping.

57. Build and distribute separate Android APKs for ARM64, ARM32 and x86_64 to reduce download size, and push pending changes to master before starting this build.

58. **Guided workout sessions (2026-11-01):** Open training sessions as independent pages, never bottom sheets. Show the fixed prescribed set one step at a time, with only its relevant repetition/time/load information and available exercise illustrations, videos and Persian instructions. Advance after the user confirms completion; do not ask them to edit prescribed values during the session.

59. **Habit text direction (2026-11-01):** Keep habit progress, user-entered units and streak text readable in Persian RTL, including English names/units. Isolate mixed-direction values and keep progress and streak in separate groups that wrap cleanly on phones.

60. **Language shadowing (2026-11-01):** Include shadowing in language practice: sentence-by-sentence listening and repetition alongside the speaker, adjustable playback speed, optional transcript, and local voice recording for self-comparison. Use the user's AI settings and expose exercise generation to the assistant and ChatGPT tools.

61. **English immersion (2026-11-01):** The entire English tab, including cards, definitions, examples, navigation, feedback, errors, dialogs and notifications, is English-only and LTR. This overrides Persian/RTL and Persian-digit defaults within English routes. Use English definitions for starter cards and translate legacy Persian content for display without losing original data or review schedules.

62. **Shared applet header (2026-11-02):** Use one reusable component in `libs/shared/packages` for the title, subtitle and top route navigation of planner, English and health. Supply text, links and icons through inputs; keep typography, icon placement and spacing consistent, while preserving each applet’s accent and English-only LTR behavior. The owner explicitly approved this composed component.

63. **Brand spelling and logo (2026-11-02):** Use exactly `Poshtetgarm` everywhere the app name appears, including headers, PWA/native notifications, email, install metadata and MCP pages. Use the official hand-and-sun logo in both the top header and sidebar. This replaces all earlier Persian brand spellings. **The Persian name «پشتت گرم» is added for search: see 181.**

64. **Assistant multiline composer (2026-11-02):** The assistant composer must wrap long text inside its bounds and support multiple lines. Enter inserts a newline; sending uses the explicit send button. Keep the composer and chat messages within the viewport on phones.

65. **Bottom-sheet motion (2026-11-02):** Give all shared bottom sheets a consistent smooth open/close animation. Keep closing faster than opening, allow interrupted transitions and swipe dismissal, and respect reduced-motion settings. Implement this in the shared wrapper/theme without changing generated Spartan Helm code.

66. **Stable loading layouts (2026-11-02):** Reduce visible layout shifts throughout the app and during main/sub-navigation. Use the shared Spartan skeletons, especially above the fold; reserve the geometry of headings, summaries and cards, avoid showing empty/default states before data resolves, and verify loading-to-content behavior with delayed responses on phones and desktop.

67. **Reusable template compositions (2026-11-02):** Whenever similar template code is used in more than two places across the apps/applets, extract it to a reusable component in `libs/shared/packages` and consume it through inputs (and projection for controls/actions). Apply this to existing templates too, including the home navigation cards. The owner explicitly authorizes shared compositions of existing Spartan wrappers for these repeated patterns; preserve native semantics, forms, RTL/LTR and stable loading geometry.

68. **Application language preference (2026-11-02):** Provide a persistent, explicit Persian/English choice for the whole application. Persian uses Persian interface copy and RTL; English uses English interface copy, Latin digits and LTR across all routes, navigation, forms, dialogs, errors and notifications. Never switch the application language based on the current applet/URL. This supersedes route-driven English-only UI in directive 61 and the global Persian-only UI default where a language has been selected. Keep user-authored data unchanged and retain English words/sentences where they are the actual subject of a language exercise. Shared locale services, translation catalogs and language controls live in `libs/shared/packages`.

69. **Populated bilingual screens and layout (2026-11-02):** Verify Persian/English with populated planner tasks, active fasting, a weight goal, a full meal plan, personal routines, exercise equipment/muscle labels and assistant suggestions. Localize complete dynamic sentences with explicit values, not isolated words in durations or program names. Synchronize Angular CDK/Spartan direction with the selected locale; keep accordion rows, mixed-direction dates/times, counters, statistics and activity labels readable and contained on phones and desktop. Use reviewed exercise terminology and preserve stored user data.

70. **Profile language and release version (2026-11-02):** Put the signed-in application's language choice in the account/profile settings, not the shared header. Show the built application's version there. Every production release gets an increased SemVer patch automatically through GitHub deployment; the displayed version must belong to the installed assets, including after rollback. Translate overdue planner tasks as “Overdue”, never “backward”.

71. **Reliable PWA language reminders (2026-11-02):** Restore the installed PWA's push registration for the authenticated account and selected language, show registration failures instead of claiming notifications are enabled, and retry after reconnecting. Language review delivery must not be blocked by errors in unrelated planner reminder queries. Verify the due-card and device delivery paths separately.

72. **Daily language reminder recovery (2026-11-02):** A missed language review reminder remains eligible after its configured Tehran time through the end of the same Tehran day, while due cards and a valid device exist. Preserve one successful reminder per device/day, disabled and suspended-card rules, and the short midnight grace for yesterday; never replay older days. This prevents a missed five-minute sweep from silently losing the whole day's review.

73. **Exercise video production library (2026-11-04):** Maintain a roadmap and an English generation prompt for every catalog exercise, covering bodyweight and all equipment. All videos use one consistent adult male animated character with approved shared reference images. Include a Google storage publication workflow with public viewer links for reviewed videos; do not assume Gemini can upload or change sharing without connected tools and authorization. Keep stable exercise slugs in filenames and the publication manifest.

74. **Bilingual fitness catalog (2026-11-04):** Show all seeded exercise names, instructions, common mistakes and workout-program titles, descriptions, exercise names and notes in the selected Persian/English application language. Preserve canonical database values, stable slugs, media URLs and user-authored content; keep reviewed display translations in the shared localization package and check coverage against the seeded catalogs.

75. **Approved exercise videos (2026-11-06):** Add jumping jack to the exercise catalog and video roadmap. The owner approves gemini_generated_video_C98E2A1A.mp4 for jumping-jack and explicitly accepts gemini_generated_video_ED7EE4D1.mp4 for roadmap exercise 02 (reverse-lunge), retaining its stable slug.

76. **Local Better skills for UI improvements (2026-11-06):** Use the accessible local Better skill collection for UI improvements, including better-layout, better-typography, better-ui, better-accessibility, better-colors and better-writing as relevant. When Better Design MCP is unavailable, continue with these local skills; do not claim MCP guidance was retrieved. Preserve Spartan wrappers, the established design system and bilingual responsive behavior.

77. **Enamad footer (2026-11-06, superseded by 122):** Display the owner-supplied Enamad seal in the public website footer for payment readiness. Preserve the official trustseal.enamad.ir verification/image URLs (id 8559991, code fx45IyoDfirdQiX27wcCauu2mXGEzE67) and origin referrer policy.

78. **Automatic acquisition analytics (2026-11-06):** Record the limited first-party acquisition events automatically without an opt-in request. Keep payloads restricted to random visitor ID, event name, language and bounded campaign fields; never send account credentials, task content or health details. Retain the account opt-out, existing opt-outs and 90-day event retention. This supersedes the earlier roadmap opt-in approach; do not record fabricated consent.

79. **No analytics toggle (2026-11-06):** Remove the analytics on/off option from account settings too. Do not show an opt-in prompt or end-user analytics toggle. This supersedes directive 78's account-toggle requirement; retain limited payloads and 90-day data retention.

80. **Zibal payment provider (2026-11-06):** Use Zibal for payments, using the owner's Digfon project as a configuration/reference implementation. Keep the supplied merchant credential only in server secrets or ignored local environment settings; never put its value in source, documentation, logs or browser responses. The reference project is `/Users/mojtabanpe/Projects/personal/digfon-monorepo`.

81. **Server Zibal credential exception (2026-11-06):** The owner explicitly permits `ssh flashcard` to set the Zibal credential in persistent server configuration if deployments preserve that configuration. Preserve file ownership/permissions and never print the credential. This is a narrow exception to directive 38 for server-secret configuration; code, local config files and built artifacts still deploy through GitHub CI/CD.

82. **SMS template variables:** SMS provider templates must use percent-delimited variables such as `%code%`, `%name%`, `%minutes%`, `%plan%` and `%expiry_date%`; curly-brace placeholders are not recognized. Use this format for every submitted SMS template.

83. **Pending SMS template IDs (2026-11-06):** Continue independent roadmap work while SMS templates await approval. The owner will supply approved template IDs in this order: AUTH_CODE, PASSWORD_RESET, PASSWORD_CHANGED, SUBSCRIPTION_ACTIVATED, SUBSCRIPTION_EXPIRING. Do not invent IDs or mark SMS delivery operational before configuration and verification.

84. **Persian conversation (2026-11-06):** Talk to the owner in Persian in every chat and session: replies, short progress updates, questions and summaries. Only code, paths, commands and identifiers stay as written. **Superseded by 123.**

85. **Freemium trial and earned extensions (2026-11-07):** Give newly registered customers a seven-day free trial. Use actual product activity to decide which follow-up offers to show. Allow eligible customers to earn additional weeks through verified actions, such as joining the official Telegram or Instagram community. After trial and earned access end, keep the app usable on the free tier. AI features require active trial, earned access or a paid plan. Enforce AI access on the server and open the shared plan-selection bottom sheet when a free customer tries an AI feature. Exact offer eligibility, verification, plan prices and the AI provider model are separate decisions.

86. **Managed AI only (2026-11-07):** Customers never configure or use their own AI provider, URL, API key, model or proxy. Poshtetgarm supplies managed AI during trial, earned access and paid access. This supersedes directive 24 and any earlier per-user provider instructions. Legacy stored credentials are never read or reused as managed credentials.

87. **Admin AI configuration and presets (2026-11-07):** Move the existing AI settings experience to the admin panel only. Keep chat, TTS and STT settings, connection tests, remembered models and saved presets that administrators can apply again. Seed the managed configuration and presets once from the explicitly designated owner account; encrypted keys stay on the server and regular customers have no provider settings. This narrow import supersedes the legacy reuse prohibition in directive 86 for that account only.

88. **Faraz SMS templates (2026-11-07):** Use Faraz SMS with sender line `20002178584475` (line superseded by 117). Approved pattern IDs in directive 83 order: `AUTH_CODE=55qc3IG5ba`, `PASSWORD_RESET=N7zuaY8kHN`, `PASSWORD_CHANGED=t7D480PuMg` (removed by 211), `SUBSCRIPTION_ACTIVATED=K1pz92FHPc`, `SUBSCRIPTION_EXPIRING=5O4Ya9gB3f`. These are template IDs, not an API key. Keep the API key in server secrets.

## Recall data (2026-10-31)

90. **Recall's decks, cards and texts come over** (owner, overrides the "no data import" part of directive 20).
    `deploy/import-recall.sh <email>...` copies the chosen Recall accounts (`memnpe@gmail.com`, `admin@recall.com`)
    with their decks, cards (SM-2 state), reading texts, keeping ids. Accounts keep their bcrypt passwords;
    `verifyPassword` accepts them and login re-hashes to scrypt.

## Deployment (2026-10-31)

91. **Push to `master` deploys.** `.github/workflows/deploy.yml` runs after CI passes: images are built on GitHub,
    then the server's self-hosted runner (`aio-server`, label `aio`, `/opt/actions-runner-aio`) loads them and
    runs `deploy/release.sh` (health check, rollback). CI must stay green (`nx format:check` included). **See 124: pushes wait for the owner. Documentation-only pushes are exempt from deployment under 136.**

## Brand (2026-10-31)

92. **The app is called «Poshtetgarm»**, not «همه در یک». The logo is a hand holding a warm sun:
    porcelain hand, orange sun (`#e88329`) on the deep-teal primary (`#18514b`). Source:
    `design-system/all-in-one/logo/poshtetgarm-1024.png`; the PWA icons and favicons are generated from it.

## Glass language and closable sidebar (2026-11-01)

97. **The language applet is glass and matches the rest of the app** (owner: "very different from the rest; make it
    glass, and very cool"). No Duolingo chunky `btn-3d` / `border-b-4` there any more: English pages sit on the
    `lx-stage` ambient light with `lx-glass` panels (`theme.css`); its accent is violet (see 99).
98. **The desktop/tablet sidebar can be closed completely** (`collapsible="offcanvas"`, header button or Ctrl/⌘+B,
    remembered in a cookie). The shell's `main` is `min-w-0` so wide content never slides under the sidebar.

99. **Health is glass too, and the accents swapped** (2026-11-01, owner): health uses the green
    (`--health: oklch(0.53 0.15 152)`), English moved to violet (`--english: oklch(0.52 0.2 293)`). Both applets sit
    on `lx-stage` with their own ambient colours (`--lx-1..4` on the applet class); health keeps the companion
    layout of directive 89, with glass cards (the `.health-calm` glass block at the end of `theme.css`).

100.  **Static text follows the language, user content is never translated** (2026-11-02, owner). In English mode every
      piece of the app's own copy is English and the layout is LTR; names, titles, units and notes the user wrote (decks,
      texts, habits, sections, tags, tasks, checklist items) are shown exactly as written: never pipe them through
      `aioTranslate`. Pass them as `{0}` values of a translated template instead of concatenating.
      `aio-dialog` shows `title`/`description` as given (callers pipe fixed copy); items the app itself creates (the
      inbox) do follow the language.

101.  **Dates follow the language** (2026-11-02, owner). Persian: Solar Hijri with Persian digits; English: Gregorian,
      English month names. Every displayed date goes through the `aioDate` pipe (`{{ iso | aioDate: { month: 'long' } }}`)
      or `AioLocale.date()` in code; never format a date with `Intl` or `faDate` directly in UI. `aio-date-input` shows a
      Solar Hijri picker in Persian and a Gregorian one in English; form/API values stay Gregorian ISO days. The health
      birth year is entered in the calendar of the active language (stored Gregorian).

102.  **Shadowing is checked and scored** (2026-11-02, owner). Every shadowing recording is transcribed by the user's
      speech-to-text and compared word by word with the sentence (`checkShadowing` in the English contracts): skipped,
      wrong and extra words are shown and listed. A finished dialogue gets a strict 0–100 session score (a missed/wrong
      word costs 1.5 words, an extra word 0.75; unrecorded sentences count 0), saved with its date in
      `english_shadowing_sessions` and shown on demand as a chart (spartan `chart` → `AioChartImports`). The check reads a
      transcript, so it judges words, not accent or intonation; say so in the UI.
      **Writing, speaking and listening are scored too** (2026-11-02, owner): writing/speaking from the mistakes in the
      AI feedback (`writingScore`: each mistake costs 1.5 words of the answer), listening by first picks on the
      comprehension questions (`listeningScore`). All four live in one table (`EnglishPracticeScore`, `kind`, mapped to
      `english_shadowing_sessions`), at `/english/practice/scores`; each mode's chart shows only its own scores.
      Tool: `list_practice_scores` (optional `kind`).
      Pass user/learning content into translated templates as `verbatim(...)` so it is never translated.

103.  **Now applies to the admin AI settings (`/admin/ai`), see 86/87; customers have no AI settings.** **AI model names are remembered** (2026-11-02, owner: "I'm afraid to change a model and forget the old one").
      Every model name saved for chat, text-to-speech (both voices) and speech-to-text is kept per service
      (`chatModels`/`ttsModels`/`sttModels`, most recent first, at most 15) and shown as chips under the field: tap to
      use it again, × to forget it (`forgetModel`). Technical fields (urls, model names, keys) carry `lang="en"` so they
      show Latin digits.
      **Saved setups** (owner, same day: "a save button per section, url and API key saved too"): «ذخیره در فهرست» stores
      the section's url, model(s) and key as a row of `user_ai_presets` (key sealed like the settings; an empty key
      field = the stored key; identical rows are not duplicated; 30 per service). Each section lists its rows in a
      spartan table (model / url, key as `…last4`, «استفاده», delete); «استفاده» makes the row current, key included,
      copied sealed. The key itself never reaches the browser.
      **No model chips, clear sections** (2026-11-03, owner): the saved setups hold the whole config, so the model-name
      chips under the fields are gone from the UI (the backend still keeps the lists). Chat, text-to-speech and
      speech-to-text each sit in their own bordered panel so the boundary between them is obvious.
      **Proxy per service** (2026-11-03, owner): each of the three sections has a «پراکسی» checkbox; when ticked, a
      proxy url (default `http://127.0.0.1:7890`, `DEFAULT_AI_PROXY`) is shown and that service's requests go through it
      (undici `ProxyAgent`, `proxyAgent()` in `net-guard.ts`). On/off and the url are stored in `user_ai_settings`
      (`<kind>ProxyOn`, `<kind>Proxy`) and in saved setups (`user_ai_presets.proxy`, null = direct).
      **ElevenLabs** (2026-11-03, owner): text-to-speech and speech-to-text have an «ElevenLabs» checkbox next to the
      proxy one; when ticked, that service calls the ElevenLabs api (not OpenAI-compatible): `xi-api-key` header,
      `/v1/text-to-speech/{voice id}` (the model fields hold voice ids, `eleven_multilingual_v2`) and
      `/v1/speech-to-text` (`model_id`, default `scribe_v1`). An empty url means `https://api.elevenlabs.io`.
      Stored as `ttsEleven`/`sttEleven` and `user_ai_presets.elevenlabs`.
      **Deepgram** (2026-11-03, owner): a «Deepgram» checkbox beside it (one provider at a time). `Authorization: Token`,
      `/v1/speak?model=<voice>` (default `aura-2-thalia-en`) and `/v1/listen?model=` (raw audio body, default `nova-3`);
      an empty url means `https://api.deepgram.com`. Stored as `ttsDeepgram`/`sttDeepgram` and
      `user_ai_presets.deepgram`. Internally `AiTarget.provider` is `openai | elevenlabs | deepgram`.

## Claude connection (2026-11-04)

106. **The MCP server serves Claude too** (owner: "write the ChatGPT MCP for Claude as well, and let the token page
     make tokens for Claude"). Same server, tools and personal tokens; OAuth always accepts the ChatGPT and Claude
     callback hosts (`DEFAULT_REDIRECT_HOSTS`: chatgpt.com, chat.openai.com, claude.ai, claude.com; `MCP_REDIRECT_HOSTS`
     adds more) and loopback http callbacks (Claude Code). The account card «اتصال به ChatGPT و Claude»
     (`web-ai-connection`) has ChatGPT / Claude / Claude Code tabs with each app's steps; the Claude Code tab builds the
     `claude mcp add … --header "Authorization: Bearer …"` command with the new token.

## Health companion reference (2026-10-30)

89. **Health companion reference (2026-10-30):** The owner supplied Gordool screenshots and authorized redesigning the health applet for their comfortable, everyday companion feel: light-gray canvas, white generous rounded cards, asymmetrical metric tiles, colorful line icons, short actions, visual meal detail sheets and approachable training cards. Keep the existing features functional; do not invent water/fasting/challenge data or copy another app's character. Other applets retain the shared workspace design.

## Fasting and weight goal (2026-10-31)

94. **Health has real fasting and a dated weight goal** (owner: "I don't see a fasting card… I can't set my goal, e.g.
    reach 85 kg in 2 months, and my current weight"). This replaces the "do not invent fasting data" part of
    directive 89: fasting is tracked from the user's own start/end times, never made up. The overview shows a fasting
    card (elapsed time, target protocol, end time, history) and a weight card (current weight, target by a date,
    weekly pace with a too-fast warning). A dated goal drives the daily calorie target (deficit ≤ 1,000 kcal,
    surplus ≤ 500, safe floors kept). Weigh-ins are one per Tehran day; the latest is the profile weight.
    Backend: `BodyService` (health api); tools in `apps/api/src/tools/health-body-tools.ts`.

## Native task recurrence (2026-10-31)

93. **Recurring tasks are native planner tasks**, including TickTick RRULE compatibility, persisted completion history, retry-safe occurrence identities, timezone-aware Today/Calendar queries, MCP CRUD/batches and existing Spartan task UI controls. Reuse the task system and preserve imported task IDs. Never insert the owner's reference schedules into production or reconcile production tasks before showing the proposed changes. Use explicit source-ID mappings and the reviewed reconciliation digest; migrations must not reset existing data. See `docs/recurring-tasks.md`.

## Won't Do and assistant memory (2026-11-01)

95. **Tasks can be closed as "won't do"** (owner: a task I won't do stays not done, is recorded, and no longer shows
    as overdue). Status `WONT_DO`: `done=true, wontDo=true` in the API (closed), kept in the completed history, reopened
    with `wontDo=false`. Exposed as `wont_do_task` / `update_task wont_do` on the ChatGPT MCP and the assistant.
96. **The assistant must remember what it did and speak Persian dates.** Each reply carries a tool log the client sends
    back; the system prompt has a Gregorian↔Solar Hijri table around today. It never completes a task the user asked to
    move, and uses `list_overdue_tasks` for «عقب‌افتاده».

## Floating assistant button (2026-11-03)

104. **The AI assistant opens from a floating round button** (owner) in the customer app, not the header: spartan
     `aioBtn size="icon"` (no new component), `web-assistant floating`, bottom-end corner above the phone bottom nav
     (`bottom-[calc(5.5rem+safe-area)]`), `md:bottom-6` on larger screens.

## Task links (2026-11-03)

105. **Tasks have links** (owner): `PlannerTask.links String[] @default([])`, http(s) only (`taskLink`, at most
     `TASK_LINKS_LIMIT` = 20; an update replaces the list). The task detail lists them with an open button (a plain
     `<a target="_blank">`, so a YouTube link opens the YouTube app on phones) and a remove button, plus a field to
     add more (a link without a scheme gets `https://`). MCP/assistant: `links` on create_task, update_task and the
     batch tools; series pass them to their occurrences.

## Trial for everyone and social weeks (2026-11-07)

108. **Every customer gets the week, each join adds a week** (owner, after seeing the AI paywall on a new account:
     «قرار بود کاربری که تازه ثبت‌نام می‌کنه یک هفته بتونه از پلن استفاده کنه و اگه توی تلگرام و اینستا هم جوین شد
     هر کدوم یه هفته به سابسکریپشنش اضافه کنه»). The trial runs 7 days from email confirmation, but never starts
     before the launch day (`TRIAL_LAUNCH`, 2026-11-07 Tehran), so accounts confirmed earlier also get a week.
     The Telegram and Instagram offers are open to every confirmed customer from signup (no wait for the trial to end,
     no activity requirement); each verified join adds one week once, queued after the trial, paid time and earlier
     rewards. Membership is still verified by support before the week is granted, and the offers stay off
     (`BILLING_TELEGRAM_OFFER_ENABLED`, `BILLING_INSTAGRAM_OFFER_ENABLED`) until the official pages exist. Admin
     accounts always have AI (`tier: 'staff'`). This refines directive 85.

## Sheet close button (2026-11-07)

109. **Bottom sheets close with a × icon** (owner: «هرجای اپ که می‌خوای باتم‌شیت ببینید به‌جای دکمه close آیکون ضربدر
     بذار»). The shared `aio-dialog` header has a 44px round × (`lucideX`, labelled «بستن»/«Close» for screen readers)
     beside the start-aligned title; never add a text «بستن»/«Close» button to a sheet's actions. Actions keep real
     choices only (save, cancel a form, clear a date).

## AI scope check (2026-11-07)

110. **A decision model keeps the AI inside the app's domain** (owner: «یک مدل تصمیم‌گیر می‌خوام که آیا سؤالی که از AI
     پرسیده می‌شه در حوزهٔ کاری این اپ هست یا نه، که کسی سوءاستفاده نکنه»). `AiScopeGuard` (`libs/api/ai`) asks a
     short classification call (temperature 0, JSON verdict) before free-text AI work: every assistant message (with
     the previous reply as context) and English card answers. In scope: planning/productivity, learning English,
     health/fitness/nutrition, the app itself and small talk; everything else (code, other homework, general
     knowledge, politics, legal/financial/medical diagnosis, prompt tricks) is refused with a friendly message
     (assistant reply, or 422 `AI_OUT_OF_SCOPE`). Admins switch it and pick its model in `/admin/ai` («بررسی حوزهٔ
     درخواست»; stored as `scopeOn`/`scopeModel` in the managed configuration, empty = the chat model). An unreadable
     verdict lets the request through (logged). A new free-text AI entry point must call it too.
     **A real decision model, not an LLM** (owner, same day: «منظورم چیزی مثل Jev بود… این‌جوری که الان هست هزینهٔ
     الکی داره»): the preferred provider is TypeSafe's **Jev** (non-generative; one `noul` yes/no question
     `in_scope`, `POST https://api.typesafe.ai/v1/systemone`, Bearer key, billed per input token only). A probability
     below `JEV_REFUSE_BELOW` (0.35) is refused. Its key is sealed in the managed configuration (`scopeKey`), with an
     optional url and proxy; it becomes the default once a key is saved. The LLM judge stays as the «chat» fallback.
     If Jev has no key, times out or errors, the request passes (logged) so an outage never blocks users. `/admin/ai`
     has a box to test a sentence against the current decision model.
     **Jev is filtered; the default is a local model** (owner, same day: «به نظر میاد که Jev فیلتره، یک جایگزین پیدا
     کن»). Provider `local` (default): `LocalScopeClassifier` runs `Xenova/paraphrase-multilingual-MiniLM-L12-v2`
     (int8, ~120 MB, a few ms) on the api server through `@huggingface/transformers` and votes by the 7 nearest
     labelled examples in `libs/api/ai/src/lib/scope-anchors.ts`; below `LOCAL_REFUSE_BELOW` (0.3) is refused. No
     request leaves the server and nothing is paid per call. The model is downloaded at image build on GitHub
     (`tools/scripts/fetch-scope-model.mjs`) into `/app/models` (`AI_SCOPE_MODEL_DIR`); the server never fetches it.
     To fix a misjudged kind of request, add Persian and English examples to `scope-anchors.ts` and check with
     `node tools/scripts/eval-scope-model.mjs` (held-out set `tools/scripts/scope-eval-set.json`, never copied into
     the examples; 41/44 right, no false refusal at 0.3 on 2026-11-07). The assistant's system prompt also tells it
     to decline off-topic requests. `chat` and `jev` (proxy only) stay selectable in `/admin/ai`.
     **The local model is opt-in** (2026-11-07): the first deploy that loaded it at api startup took the server's
     deploy runner down (job died mid-release, runner offline; cause unconfirmed, memory suspected). It now loads
     only when `AI_SCOPE_LOCAL_MODEL=on` is set in the server's env, lazily on the first checked request, with one
     ONNX thread; otherwise requests pass unchecked (logged once) and only the assistant prompt declines off-topic.
     Turn it on only after checking the server's free memory (~400 MB needed).

## PWA updates (2026-11-07)

111. **Preserve the current customer PWA behavior.** The owner confirmed that installation and updates work
     as expected with `index.html` in the service-worker asset list. Keep that entry and the current
     network-first navigation policy. Offline startup is outside the growth roadmap.

## Parallel work split (2026-11-07)

112. **Claude, ChatGPT/Codex and the owner work on the marketing roadmap at the same time** (owner: «میخوام کارهارو
     تقسیم کنی بین خودت و چت جی پی تی و من همزمان با جفتتون کار کنم»). The lanes, task IDs and claim protocol are in
     the «Work split» section of `docs/roadmaps/aio-growth-v1.md`: each agent takes items only from its own lane,
     claims an item (commit + push of the status line) before starting, and writes requests for the other lane there
     instead of editing that lane's files. Owner-only items (decisions, logins, devices, Iranian network) are listed
     there too.

113. **Check formatting before every push.** Run `pnpm nx format:check` before sending any commits.
     In a master-only checkout, use `NX_BASE=origin/master` so Nx compares against the remote branch.

## Ambient light everywhere (2026-11-08)

114. **Every customer page has the ambient background light** (owner: «in english and health tab i had an shadow color
     on whole page but in the others have not» → chose «به همه اضافه شود»). This extends directives 97/99: the planner
     shell is an `lx-stage` with blue `--lx-1..4` on `.applet-planner`, and the layout gives the pages outside the
     applets (home, account, subscription) `lx-stage lx-brand` (teal and the logo's sun). Keep the pastels light
     (L ≥ 0.86, as English) so text contrast does not change, and never stack two stages on one page.

## Faraz SMS API (2026-11-08)

115. **Faraz SMS goes through Faraz's own API** (owner sent https://docs.iranpayamak.com/ and the key with «خودت
     بذار»). `SmsService` posts patterns to `https://api.iranpayamak.com/ws/v1/sms/pattern` with the key in the
     `Api-Key` header (`code`, `attributes`, local `recipient` `09…`, `line_number`, `number_format: english`); IPPanel
     Edge refuses Faraz keys. The owner allowed Claude to write `FARAZ_SMS_API_KEY` into the server's
     `/opt/all-in-one/shared/.env` over `ssh flashcard`, like directive 81 for Zibal: back up the file, keep its owner
     and mode, never print the key. Check a key read-only with `GET /ws/v1/account/balance`, which sends nothing.

## Plan prices, AI limits and shared speech cache (2026-11-08)

116. **Plans, prices and AI limits are decided** (owner: «قیمت ها تایید، سقف هارو خودت بذار، کش رو هم پیاده کن»).
     Plans in Toman: monthly 249,000; three months 649,000; yearly 1,990,000; no automatic renewal; planner, flashcards
     and health stay free forever, AI is the paid part (with trial and earned weeks, directive 108). Plans are entered
     in `/admin/billing` (directive: plans are admin-managed, nothing seeded). Daily AI limits (`DEFAULT_AI_QUOTAS`):
     trial and earned 200k chat tokens, 5,000 speech characters, 30 recordings; paid 600k, 15,000, 60 (speech limits superseded by 157 and 158, chat limits by 187). Speech audio is
     cached for all accounts (`speechCacheKey` without the user), so a text is paid for once; access is still checked
     before the cache. Watch the cost per paid user in `/admin/ai` and revisit prices or limits if it passes about
     100,000 Toman a month.

## Faraz service line (2026-11-08)

117. **SMS go out from Faraz's public service line `3000505`** (owner: «از 3000505 استفاده کن»). Faraz accepted every
     code sent from the account's line `20002178584475` (`sent`, no blacklist, no error) but none was delivered: that
     line is dedicated, not a service line (`service: false`). `FARAZ_SENDER` in `sms.service.ts` is `3000505`;
     `FARAZ_SMS_SENDER` can still replace it. Delivery is read from Faraz's `GET /ws/v1/send_request` counters
     (`sent_count`, `delivered_count`, `blacklist_count`), never assumed from a 2xx.

## No early renewal (2026-11-08)

118. **While a plan is active, no buy buttons** (owner, after paying and then pressing «پرداخت و تمدید» again: «فک میکنم
     نیازی به وجودش نیست وقتی پلن دارم»). `/app/billing` hides the plan buttons while paid access has more than three
     days left and says renewal opens in the last three days (`canBuyPlan`, `BILLING_RENEW_WINDOW_MS` in the billing
     contracts, the same window as the SUBSCRIPTION_EXPIRING SMS). `BillingService.checkout` refuses earlier purchases
     with 409 `BILLING_STILL_ACTIVE`, so an old tab cannot charge twice. A renewal still starts at the current end.

## SMS login (2026-11-08)

119. **Sign in and sign up with an SMS code** (owner: «لاگین و ثبت نام هم میخوام با کد otp انجام شه»). The Faraz pattern
     for it is `LOGIN_CODE=8WrT7o0zjD` (text «Poshtetgarm / کد ورود شما: %code% / اعتبار: %minutes% دقیقه / این کد را به
     هیچ‌کس ندهید.»; `%code%` numeric 6, `%minutes%` numeric 2), alongside the directive 88 patterns. Existing email
     accounts keep working; a confirmed phone can also sign in with a code. **A phone alone is enough** (owner: «فقط
     شماره کافیست»): a new account can be created with only a confirmed mobile number, the trial starts when that number
     is confirmed, and an email can be added later from the account page.

## Android stores (2026-11-08)

120. **Cafe Bazaar and Myket builds pay through the store** (owner chose separate store builds with each store's
     billing; both stores forbid an outside gateway for digital goods, Myket requires equal prices everywhere). The
     Android shell has flavors `direct` (GitHub Releases, Zibal), `bazaar` (Poolakey) and `myket` (Myket billing
     client); store builds announce themselves in the user agent (`PoshtetgarmStore/<store>`), and in them nothing
     mentions or opens Zibal or a web payment. Each plan is a **consumable** store product whose SKU is the plan code
     with `-` → `_`, at the plan's exact price; the purchase is consumed only after `POST /api/billing/store/verify`
     has checked it with the store's developer API and activated it through the same locked `activate` as Zibal (one
     activation per purchase token, payload = the account). Store API credentials live only in server env; the
     public store keys are repository variables. Owner steps: `docs/android-stores.fa.md`.

## Second-contact week (2026-11-08)

121. **Confirming the second way to reach the account earns one week** (owner: «اگه کسی با ایمیل ثبت نام کند اگه
     شمارشو ثبت کرد و تایید otp داد یک هفته اضافه شه» and «کسی هم که با شماره ثبت نام کرده اگه ایمیلشو تایید کرد یه هفته
     اضافه شه»). An email account that confirms a mobile number by SMS code, and a phone-only account (directive 119)
     that adds and confirms an email, each get one week, granted automatically at that confirmation, once per account
     (removing and re-adding earns nothing more; an account cannot earn it both ways), queued after the trial, paid
     time and earlier weeks like the social weeks of directive 108. Confirmations made before this change do not earn
     it retroactively. Phone-only accounts can add an email on the account page (a confirmation link, like signup).
     The billing page offers it as a reward card that links to the account page.

122. **Remove Enamad from the public footer (2026-11-08).** The owner reported that the seal does not load across networks. Remove its image and verification link from the public footer.

123. **English conversation (2026-11-08).** Talk to the owner in English in every chat and session: replies, short
     progress updates, questions and summaries. Only code, paths, commands and identifiers stay as written. This
     supersedes directive 84. **Superseded by 146.**

124. **Push only when the owner asks (2026-11-08).** The owner: «سعی کن هر کاری که انجام میدی از این به بعد پوش نکنی
     چون باعث دیپلوی میشه و مشتری‌ها پاپ اپ ریلود رو میبینن. هر موقع خودم گفتم پوش کن». Every push to `master` starts a
     release (91) and the installed customer PWAs then show their update prompt, so work normally — edit, test, commit
     on local `master` — but leave the commits unpushed until the owner says to push, then push the queued commits
     together in one release. This supersedes the "push immediately" part of 16 and 91; it does not change what goes
     into a commit.

125. **Full Gemini exercise-video prompts (2026-11-09).** Always give the owner the full standalone prompt for every Gemini exercise-video take, including revisions after review. Include the references, setup, movement, acceptance criteria and export settings so it can be pasted into a fresh Gemini chat.

126. **Exercise-video acceptance (2026-11-09).** The owner accepts clips that demonstrate roughly 80% of the movement correctly. Treat this as a practical review standard. Accept minor differences in framing, timing, likeness, loop polish and form when the defining movement is clear and the clip remains suitable for instruction. Record material imperfections. A different movement or a materially unsafe demonstration still needs revision.

127. **Runway Gen-4 Turbo for exercise videos (2026-11-09).** Model naming in owner-facing prompts superseded by 137. Name Runway Gen-4 Turbo explicitly in future exercise-video prompts and tell the owner to select it in Runway Tools. Default to a single five-second, 720p image-to-video generation using a starting image of the approved coach already in the correct opening pose. Preserve the option to use a different model when the owner requests one.

128. **Literal exercise-video prompts (2026-11-10).** Assume the video generator will infer nothing. Use short, concrete instructions, one action per step, and explicit screen directions and equipment contact points. State what starts in contact, what moves, what stays fixed, and what the last frame must show. Put the most important visual constraint first. Keep each prompt standalone as required by 125.

## Instagram acquisition focus (2026-11-11)

129. **Focus the current marketing work on Instagram.** The owner confirmed a new YouTube account named
     `poshtetgarm`, with `utm_medium=organic_social` and `utm_campaign=youtube_channel`, then asked to focus on
     Instagram. Keep YouTube recorded for attribution; prioritize the Instagram acquisition experiment.

130. **Custom Pomodoro and completion push (2026-11-11).** In planner focus, offer 15, 30, 45 and 60 minute presets (replace 25 with 30), allow a custom duration in minutes, and send a push notification when the Pomodoro ends. Pauses, resets and manual finishes cancel the running notification deadline; resumed timers schedule the remaining duration.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:

- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).

131. **Actionable in-app notification sheets (2026-11-13).** Deliver persistent/actionable in-app notices through a shared Spartan bottom sheet. On entry to the signed-in app, call a general authenticated notifications API; the server decides what to show and remembers dismissals. Support arbitrary notices. Start with users nearing trial expiry: offer subscription purchase or the available Telegram/Instagram earned-week flow; joining still requires the existing reward verification.

132. **Focused acquisition journeys (2026-11-13).** Provide English, planner and health landing experiences selected by campaign or explicit/remembered interest. Keep a concise general entry for unknown visitors, carry interest through signup into the matching applet, and measure signup and first-action outcomes. Use the installed design guidance, explicitly including `better-ui`, and retain shared Spartan wrappers, bilingual layouts and the established design system.

133. **Local phone-signup preview (2026-11-13).** The owner requested checking the phone signup UI locally with an empty SMS key. Development builds may show a clearly labeled, non-sending phone-form preview when SMS is unavailable; production must still require a configured SMS provider. Keep real keys out of commits.

134. **Recover after an assistant scope refusal (2026-11-13).** The owner requested fixing valid meal-log requests being rejected after a scope refusal. Do not include the standard Persian or English scope-refusal reply as context for the next scope check; retain ordinary assistant context for follow-ups and continue checking new off-topic requests. This refines directive 110.

135. **Chosen fasting times (2026-11-13).** The owner can start or end a fast at a chosen date and time instead of always using the current moment. Keep the existing 72-hour limit for backdated starts; an end must fall between the start and now. Leaving the end untouched still finishes at the server clock.

136. **Skip deployment for documentation-only pushes (2026-11-14).** A push to `master` that changes only documentation must not build or deploy production. Compare the full push, including all commits; mixed code/documentation pushes still deploy after successful CI. Keep documentation CI checks and explicit manual deployment available. Documentation exemptions are Markdown/MDX/reStructuredText files and `docs/`, `design-system/`, `graphify-out/`. This refines 91 and 124; pushing still requires the owner's request.

137. **Omit model names from exercise-video prompts (2026-11-14).** The owner requested that prompts contain no model name. Keep the full standalone references, setup, movement, acceptance criteria and export settings required by 125/128. This supersedes the model-naming requirement in 127.

138. **Distinguish Android distributions in usage reports (2026-11-14).** Track Cafe Bazaar, Myket and the global/direct APK separately, alongside PWA and browser usage. Use the current store user-agent labels and native bridge so existing APKs do not need an update. Keep client usage independent of marketing campaign attribution; report observed app use, not verified installs or unique people, and preserve the analytics opt-out.

139. **Conceptual English AI Instagram Reel (2026-11-15).** For the current English-learning Instagram Reel, the owner requested a Runway prompt that imagines the app's AI capabilities visually without using app screenshots. Use conceptual scenes grounded in actual features; this supersedes the real-screen creative requirement for this Reel only.

140. **Persian-only AI Reel copy and voice (2026-11-15).** The owner specified that the current conceptual English-learning Instagram Reel must be in Persian: all editorial on-screen copy, captions, narration and any generated dialogue must be Persian. The subject is learning English, but do not add English advertising copy or English character dialogue. Refines 139.

141. **Concrete English AI Reel and vertical edit (2026-11-15).** The owner rejected the abstract book/café video as unrelated. For the current Reel, show a concrete imagined software flow (AI help, explanation/example and pronunciation playback), without app screenshots. The owner supplied the generated clip and authorized reframing it into a vertical Reel, cleaning peripheral UI, adding Persian copy and an official branded ending. Refines 139/140.

142. **Publish the reviewed Persian English AI Reel (2026-11-15).** After receiving the reviewed 13-second vertical MP4, the owner explicitly instructed «پابلیش کن». This authorizes publishing that Reel to the established Poshtetgarm Instagram account; it is not a standing authorization for future posts. Publication evidence and the exact caption live in the Instagram roadmap.

143. **Admin-only expense management applet (2026-11-15; admin-only superseded by 160).** The owner requested a new expense management section («مدیریت مخارج») visible only to admin users for now (`role === 'ADMIN'`). Features: expense categories with icons, colors, monthly budget tracking, and AI keywords; logging individual and batch expenses; financial analytics and daily spending charts; full AI decision-making support using the decision model (`LocalScopeClassifier` / `AiScopeGuard.chooseOption` / Jev / Chat classification, with keyword fallback) to automatically determine the appropriate category for any expense.

144. **Persian dinner-choice health advertisement (2026-11-16).** The owner requested an approximately 30-second Persian comedy ad: a wife asks what to cook, her husband repeatedly says he does not know, their verbal disagreement escalates, and he gets a recipe from the app's health section. The owner asked to send the prompt to Higgsfield and produce narration and captions, selected the Primary connection, and explicitly approved its active unlimited allowance. Keep the cooking/recipe capability concrete, preserve Persian dialogue and copy, and do not infer authorization to publish this new ad from directive 142.

145. **Hourly dinner-ad follow-through (2026-11-16).** For the existing Higgsfield dinner-choice ad job, the owner asked to check once per hour and continue the work when it is ready. Reuse the submitted job; on completion inspect the media, finish Persian captions/narration and official branding, and deliver the review file. This does not authorize a replacement generation or social publication.

146. **Persian conversation again (2026-11-16).** The owner: «به فارسی با من صحبت کن». Talk to the owner in Persian in every chat and session: replies, short progress updates, questions and summaries. Only code, paths, commands and identifiers stay as written. This supersedes directive 123.

147. **Rebuild the rejected dinner ad with unlimited generation (2026-11-16).** After rejecting the dubbed review for poor lip synchronization, the owner explicitly requested «دوباره بسازش و نامحدود». This authorizes a replacement generation for this ad using the Primary account and its unlimited allowance only. Generate mouth movement against the Persian dialogue reference and inspect the returned result; do not spend credits or publish. This supersedes the no-replacement restriction in 145 for this requested rebuild.

148. **Reminder SMS for inactive accounts (2026-11-16).** The owner approved non-transactional reminder SMS («بله فرستاده شود. قالب بده») for accounts with a confirmed phone and no push device: `REMINDER_START` (day 1, nothing created), `REMINDER_RETURN` (day 3, not returned) and `TRIAL_ENDING` (`%days%`). Each at most once per account, with an account setting to turn them off; texts and status live in `docs/roadmaps/aio-activation-v1.fa.md`. Send nothing until the owner supplies the approved Faraz pattern IDs; never invent IDs (as in 83).

149. **Reminder SMS pattern IDs (2026-11-16).** The owner supplied the approved Faraz pattern IDs for directive 148, in order: `REMINDER_START=MThe3g4xrU`, `REMINDER_RETURN=Y4Qm4Qf3pv`, `TRIAL_ENDING=HAFXaRVsmQ` (`%days%`). They are template IDs, not an API key, and are sent from the service line of directive 117. **Names and texts superseded by 150.**

150. **Informational reminder patterns (2026-11-16).** Faraz refused the first texts («ایجاد پترن بصورت تبلیغاتی امکانپذیر نیست. پترن باید بصورت اطلاع رسانی باشد»), so SMS patterns must be informational, never promotional, and carry no «لغو11». The owner supplied the IDs for the replacement texts: `ACCOUNT_READY=MThe3g4xrU` (no variables), `DAILY_SUMMARY=Y4Qm4Qf3pv` (`%count%`, sent only when the account really has tasks or cards for the day), `TRIAL_ENDING=HAFXaRVsmQ` (`%days%`). Texts live in `docs/roadmaps/aio-activation-v1.fa.md`. This supersedes the names and texts of 148/149; the once-per-account rule and the account setting of 148 stay.

151. **First-step page before home (2026-11-16).** The owner approved («قبوله، طبق همون ترتیب طرح شروع کن») the activation roadmap's order and its goal step: an account that has not skipped the guide, finished its first step or created data of its own goes to the focused `/welcome` page (outside the shell) before home or an applet, picks one goal, does that goal's first action there and is then offered notifications. Skipping stays one tap away; established accounts never see it. Work proceeds in the release order of `docs/roadmaps/aio-activation-v1.fa.md`.

152. **Approve the complete dinner-ad audio before video (2026-11-16).** After the second video still distorted Persian speech, the owner requested the whole exact dialogue and said «اول از ویس مطمین شیم بعد», then approved the dialogue-only workflow. Prepare the complete Persian exchange, including «یه لحظه… از بخش سلامت می‌پرسم. با مرغ و سیب‌زمینی چی بپزم؟», as an audio preview. Use the selected Ainsley/Archie voices and unlimited allowance; obtain the owner’s listening approval before any further video generation. Do not treat generated video audio, automatic transcription or silence as listening approval. This narrows 147 until audio is approved.

153. **Approved dinner-ad audio; show the man using Poshtetgarm (2026-11-16).** The owner approved the full audio preview («همین خوبه») and requested «فقط نشون بده مرد توی پشتت گرم میزنه». Preserve `/Users/mojtabanpe/Downloads/Poshtetgarm-Dinner-Dialogue-Audio-v3.mp3` unchanged. Proceed with visuals showing the man opening Poshtetgarm, using health and entering the recipe question. Retain the existing unlimited-only funding and no-publication limits. This satisfies the listening gate in 152; it does not authorize regenerating approved speech.

154. **Morning tasks digest at 10:00 (2026-11-16).** The owner judged the proposed 08:30 default «خیلی زوده». The planner's morning digest of today's open tasks defaults to 10:00 Tehran time (`DAILY_TASKS_DEFAULT_TIME`); each user can still change it. Do not default a routine reminder to earlier than mid-morning without asking.

155. **The native shell lives in this repository (2026-11-16).** The owner asked to correct directive 30 («دستور ۳۰ رو اصلاح کن») after the comparison showed `/Users/mojtabanpe/Projects/personal/hybrid/Poshtetgarm` is an older copy (1.0.2, no store billing, not a git repository). The Android and macOS WebView shell is maintained only in `native/poshtetgarm`; the `direct`, `bazaar` and `myket` APKs are built from it by the `Android APK` workflow on GitHub (the published 1.0.4 came from run 42482248309) and the store builds are signed with the release key held in GitHub secrets. Never build a release from the `hybrid` copy or edit it as the source. The Cafe Bazaar and Myket apps are WebViews of `https://poshtetgarm.ir/app`, so web releases reach them without a store update. The logo and branding rules of 30 stay.

156. **Publish the approved dinner-ad v4 to Poshtetgarm Instagram (2026-11-17).** The owner approved the completed v4 review («خوبه»), then explicitly instructed «پابلیش کن تو پشتت گرم». This authorizes publishing that exact 30.666667-second review video with its prepared Persian caption to the established @poshtetgarm Instagram account. This supersedes the no-publication restriction in 144/147/153 for this approved ad only, and is not standing authorization for future posts. Record the resulting media ID, permalink and read-back evidence in the growth roadmap.

157. **Paid speech limit 3,000 characters a day (2026-11-17).** After the first production cost read (an assistant
     message ≈ 940 Toman; a paid account using 15,000 speech characters every day could cost ≈3.7M Toman a month in
     speech alone, against a 249,000 Toman plan), the owner chose «Lower to 3,000». `DEFAULT_AI_QUOTAS.paid.tts` is
     3,000; chat and recordings are unchanged. Limits saved in `/admin/ai` still override the defaults (none were
     saved on 2026-11-17). This supersedes the paid speech number in 116.

158. **Trial speech limit 3,000 characters a day (2026-11-17).** Once paid speech dropped to 3,000 (157), trial and
     earned-week accounts still had 5,000, more than paying customers. The owner chose to lower them in the same
     release («With trial limit»): `DEFAULT_AI_QUOTAS.trial.tts` and `.earned.tts` are 3,000. Chat and recordings are
     unchanged; limits saved in `/admin/ai` still override the defaults.

159. **Expenses has its own ambient colour (2026-11-17).** The owner: «رنگ پس زمینه مخارج رو هم از سلامت متمایز کن».
     `.applet-expenses` ambient light is warm amber and peach (`--lx-1..4` at hues 75, 40, 100, 15, L ≥ 0.88), no
     longer green like health. Buttons and the active tab follow too (owner: «رنگ دکمه‌ها و تب فعال مخارج هنوز سبز است… این اشتباهه»):
     `--expenses` is amber `oklch(0.55 0.15 55)` (white text 5.1:1). Recorded in `design-system/all-in-one/MASTER.md`.

160. **Expenses is an opt-in experiment for every account (2026-11-17).** The owner: «مخارج رو هم برای همه کاربران
     اجازه بده ک فعال کنن ولی دیفالت فعال نباشه، فقط جلوش بنویس آزمایش». Every account can turn on «مدیریت مخارج» in
     the account page's applet list, where it carries an «آزمایشی» badge; it is off by default (`EXPERIMENTAL_APPLETS`,
     `DEFAULT_CUSTOMER_APPLETS` in the shared user schema; column default without `expenses`; migration
     `20261117155633_expenses_opt_in` removes the default-given `expenses` from customer rows). The api reaches
     customers only after they turn it on (`ExpensesEnabledGuard`); the default-category routes stay admin-only; the
     route uses `appletGuard('expenses')`. Admins keep their current choice. This supersedes the admin-only part of 143.

161. **Ask store users for a rating, once (2026-11-18).** Most new accounts come from Cafe Bazaar and Myket and both
     listings had no ratings; the owner approved («Yes, build it») an in-app request. The in-app notifications API
     (131) creates a `rate:<store>` notice only when the request comes from a store build (`PoshtetgarmStore/bazaar|myket`
     in the user agent), for a customer whose account is at least 3 days old and who has activity on at least 3
     separate Tehran days (`RATE_PROMPT_ACTIVE_DAYS`). Its button opens that store's app page; closing or tapping it
     ends it for good. In store builds outside links open with a plain navigation, which the Android shell hands to the
     store app or browser, so existing APKs need no update.

162. **Generate Poshtetgarm ad shots with the ywa_ai video settings (2026-11-18).** The owner: «از تنظیمات ساخت ویدیو در
     پروژه ywa_ai استفاده کن». Video shots follow `/Users/mojtabanpe/Projects/personal/ywa-ai` (README «Episode pipeline»,
     `tools/episode/brief.ts`): one continuous 9:16 shot of about 8 s per English prompt, fixed character descriptions for a
     consistent face, Google Flow with Omni 1.2 Flash by default (24 credits per 8 s shot; `veo-3.1-lite` 10), then the
     Veo API, then Higgsfield; Reels stay under 25 s; 1080×1920 edit with timed Persian captions. Only the generation
     settings are shared: Poshtetgarm content is never published to `@ywa_ai` or its YouTube channel, and spending
     credits or publishing still needs the owner's yes for each piece.

163. **Task detail save button and duration-gated focus action (2026-11-18).** The owner: «یه دکمه واسه سیو بذار / تسک اگه دیوریشن نداره هم شروع تمرکز رو بردار از کارت». In `planner-task-detail`, provide an explicit Save button («ذخیره», with Cancel when dirty) for title and description edits rather than saving silently only on blur, and show the «شروع تمرکز» button only when the task has `durationMin` set.

164. **Publish the «با یه جمله» Reel; host Reel files in the `ywa` Drive folder (2026-11-18).** The owner approved the
     assembled draft and caption («Good, write caption»), then said «Publish», and named the hosting place for the public
     video link: «تو فولدر ywa توی گوگل درایو» (rclone remote `ywa:`, as the ywa_ai pipeline uses). This authorizes that
     one Reel on @poshtetgarm only; it is not standing authorization for future posts. Future Reel files that need a
     public URL for Windsor go to the same Drive folder (never to @ywa_ai or its channel, as 162).

165. **Clear first screens and signup source (2026-11-18).** The owner's friends found the landing page and the
     signed-in home crowded with slogans and unclear about what to do, a failed notification setup on `/welcome` left
     only «I won't turn it on» as a way in, and signups from LinkedIn and the APK were not attributed. The landing page
     says plainly what the app does, shows real screens and one next step (start free; Cafe Bazaar and Myket first,
     direct APK and iPhone folded away). The home page is a today view with actions (add and tick today's tasks, cards
     due, calories and exercise), no slogans. Push actions give the controls back after `PUSH_ACTION_TIMEOUT_MS`, and a
     failed setup offers «ورود به برنامه» and a retry. Each account keeps the app or browser it signed up in
     (`users.signupClient`, `/onboarding/source`), shown in the admin dashboard; in-app browsers of Instagram, LinkedIn,
     Telegram and Facebook are their own clients. The owner rejected a «از کجا آشنا شدی؟» question: do not ask it.

166. **No filler; reach the first action fast (2026-11-18).** The owner: «چرت و پرت ننویسی تو سایت. کاربر باید خیلی
     سریع برسه به شروع کار». The public site and the customer app carry no slogans, motivational lines, intro text or
     feature tours. Every page shows only what the user needs to act, and the path from landing to the first real
     action (add a task, review a card, log a meal) takes as few taps and screens as possible. A new step or text that
     delays the first action needs a reason; otherwise leave it out. This extends 165.

167. **Clean up every listener (2026-11-19).** The owner: «unsubscribe this fucking events every where you have to».
     Every `addEventListener`, RxJS subscription, `setInterval`/repeating `setTimeout` and observer (`ResizeObserver`,
     `MutationObserver`, `IntersectionObserver`) in frontend code is removed when its owner is destroyed:
     `takeUntilDestroyed()`, `DestroyRef.onDestroy`, an `AbortController` `signal` on the listener, or `{ once: true }`.
     One-shot HTTP calls that complete on their own and timers that clear themselves are fine. Check this in every
     change and fix any leak you find in passing.

168. **Telegram bot for return and quick logging (2026-11-19).** The owner chose the Telegram bot («۱») and its
     open points: a **new user-facing bot** (the owner creates it with BotFather; `@poshtetgarm_develop_bot` stays for
     channel posts), reached through a **small relay outside Iran** (a Cloudflare Worker that forwards calls to
     `api.telegram.org` and the webhook back to `poshtetgarm.ir`; it holds no bot token and accepts only a shared
     key), and a message from an account **without AI access gets a «subscription needed» reply** instead of a task.
     Version 1: link an account with a one-time `t.me/<bot>?start=<code>` link, the 10:00 morning summary (154) in
     Telegram, and logging by message through the assistant's tools, scope check (110) and daily limits. Plan and
     status: «ربات تلگرام» in `docs/roadmaps/aio-activation-v1.fa.md`.

169. **Telegram relay and server settings by Claude (2026-11-19).** The owner: «۲ و ۳ رو خودت انجام بده» and sent the
     token of the new bot `@poshtetgarm_bot`. Claude deployed the relay as the Cloudflare Worker
     `poshtetgarm-telegram-relay` (`https://poshtetgarm-telegram-relay.memnpe.workers.dev`, secret `RELAY_KEY`) and
     wrote `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_API_URL` and
     `TELEGRAM_RELAY_KEY` into the server's `/opt/all-in-one/shared/.env` over `ssh flashcard`, like 81 and 115: back up
     the file, keep its owner and mode, never print or commit the values. Code still deploys only through GitHub (38).

170. **The Telegram bot requires the main channel (2026-11-19).** The owner: «اینم توی ربات بذار که برای استفاده باید
     تو کانال اصلی پشتت گرم جوین شن». Linking, logging by message, the ✓ buttons and the morning summary work only
     for members of `@poshtetgarm` (`TELEGRAM_REQUIRED_CHANNEL`; `getChatMember`). A non-member gets a join button
     and «عضو شدم», which checks again and finishes a pending link. Only a channel admin can read members, so
     `@poshtetgarm_bot` must be an admin of the channel; until then, or when Telegram cannot be reached, the check
     lets users through (logged) rather than locking everyone out.

171. **Read anything on the server (2026-11-19).** The owner: «رو سرور هر چی دوس داری بخون» (then «ssh flashcard»).
     Claude may read the production server over `ssh flashcard` without asking each time: logs, container state,
     configuration file names and read-only database queries. Reading never prints secrets or personal data into the
     chat beyond what the task needs; anything that changes the server, its files or its data still needs the owner's
     word (38, 81, 115, 169).

172. **A clear menu in the Telegram bot (2026-11-19).** The owner asked whether the bot has a proper menu, then said
     «بله» to the proposal. After linking, the bot shows persistent buttons above the keyboard: «کارهای امروز»
     (today's open tasks and due cards on demand), «شادوینگ» and «راهنما» (a short, direct help, 166); `/stop` removes
     them. The Telegram Menu lists `/today`, `/shadow`, `/help` and `/stop`, with the bot's description, in Persian and
     English; the api registers them at startup (`registerMenu`), so they stay in code, not set by hand.

173. **Publish the expenses motion graphic to Instagram and Telegram (2026-11-19).** The owner approved the 20-second
     expenses video with Persian narration (Gemini TTS, voice Kore, the ywa_ai voice settings: «Kore is good»), asked for
     captions («آماده کن») and then said «مخارج رو تو جفتش بذار». This authorizes that one video with its prepared
     captions on @poshtetgarm Instagram and the @poshtetgarm Telegram channel only; it is not standing authorization
     for future posts (the Telegram bot video is not approved for publishing). Evidence lives in the growth roadmap.

174. **Everything the app has, in the Telegram bot too (2026-11-19).** The owner: «من منوی سلامت و کامل زبان و مخارج رو
     میخوام داشته باشم، یعنی هرچی ک اپ داره اینجام باشه». `@poshtetgarm_bot` shows the sections the account has on
     (`resolveEnabledApplets`; expenses only after the user turns it on, as `ExpensesEnabledGuard`) in its reply
     keyboard and as `/planner`, `/english`, `/health`, `/expenses`: planner (today, overdue, new task, habit check-in),
     health (today's calories and macros, meal logging, fasting start/end, weigh-ins, weight goal, the routine day),
     English (card review with show-answer and the app's four grades, deck choice, shadowing, listening, writing,
     speaking, reading; scores saved like the app's) and expenses (one or several expenses with the decision-model
     category, month report, per-category budgets with the over-budget warning). `TelegramSectionsService` calls the
     applet services; free text it cannot read (a meal, an unclear expense) goes through the assistant. Buttons and
     typed values that need no AI work for every linked account; meals, practice generation and feedback, AI reading
     texts and assistant fallbacks need AI access, with the scope check (110) and daily limits. Channel membership (170)
     still gates everything.

175. **Android reminders are scheduled on the device (2026-11-19).** All four failed notification opt-ins were in
     the Bazaar/Myket apps and never reached the server: FCM needs the phone itself to reach Google, which is blocked
     in Iran, and no relay can fix that leg. The owner agreed («اوکی») to local notifications: from shell 1.0.6 the
     Android app does not use Firebase; the web app sends the next week's timed reminders
     (`GET /api/push/local-schedule`: task and habit reminders, language review, morning summary, a running
     Pomodoro's end, the Saturday report and first-week nudges, and the trial-ending reminder; at most 60) to the app;
     the app schedules them with `flutter_local_notifications` (inexact, no exact-alarm permission, kept across
     reboots). The owner asked why every 10 minutes and not at the moment of change: the schedule is resent right
     after every saved change in the app (`localScheduleInterceptor`: non-GET planner, push, English and assistant
     requests, a burst resyncs once), and on open and return to the front for changes made in Telegram or ChatGPT.
     macOS and the PWA are unchanged.

176. **Hard steps are done inside a bottom sheet (2026-11-19).** The owner: «ما میتونیم از قابلیت باتم شیت استفاده کنیم
     برای کارهایی که کاربر سخت انجام میده… توی همون باتم شیت بهش اجازه اتصال تلگرامو بدیم», then «هر ۷ تا ی اینارو
     درست کن». The in-app notices (131) carry a `widget` (`IN_APP_WIDGETS`), and the sheet embeds the form that finishes
     the step: turning on reminders, linking Telegram, confirming a phone or adding an email (the week of 121), a daily
     repeat for a task added on several days, a weight goal, five quick card reviews, the Telegram/Instagram weeks (108)
     and the ChatGPT/Claude connection. The server decides (`InAppPrompts`, `apps/api/src/in-app-prompts.ts`): only after
     the account has used the app on 2 separate days (166; day one: see 178), one prompt at a time and never while another notice is open,
     3 days apart, each kind once (a review again only after a new idle spell). A new hard step gets a widget there
     rather than a link to a settings page. The widgets load lazily (`apps/customer/src/app/prompts`).

177. **Publish the Telegram bot motion graphic to Instagram and Telegram (2026-11-19).** After the expenses video (173),
     the owner said «موشن گرافی تلگرام رو هم پست کن» and approved the drafted captions («Yes, publish to both»). This
     authorizes that one 20-second video (`poshtetgarm-telegram-fa.mp4`) with those captions on @poshtetgarm Instagram
     and the @poshtetgarm Telegram channel only; it supersedes 173's «not approved» note for this video and is not
     standing authorization for future posts. Evidence lives in the growth roadmap.

178. **Bring new accounts back on day two (2026-11-19).** Production numbers (14 days, read-only): 58 signups, 23 did
     something, and only 4 of 41 accounts older than a day came back on a later day; 5 of 6 English starters copied a
     deck and never reviewed. The owner chose all three fixes («هر سه را بساز»): on day one, once the `/welcome` first
     step is done, the in-app prompts (176) offer only a way back (the Telegram link; for the English goal first
     reminders with the 20:00 review reminder), the rest still waits for day two; the English `/welcome` step goes
     straight to the cards, with no reminders page before the first review; and an informational `FIRST_STEP` SMS on
     day two for an account with nothing of its own (83, 150). The owner supplied its pattern ID: `FIRST_STEP=3Bqys4unKE`
     (no variables).

179. **Share progress across Codex, Claude Code and Gemini (2026-11-19).** The owner asked that other agents be able
     to see what was done and continue. Extend directive 107 to Gemini. `AGENTS.md` remains the sole instruction
     source. `GEMINI.md` only imports it, just as `CLAUDE.md` does. Keep the verified result, remaining work, and next
     authorized step in the relevant roadmap and its index. Use that record when resuming in another agent. Follow
     directive 124 for pushing.

180. **Reminders are on by default (2026-11-20).** The owner asked «نمیشه اعلان دیفالت روشن باشه و اگه کسی خواست بره
     خاموش کنه» and then chose «همه روشن». The Android app (shell 1.0.6+, local reminders of 175) turns its reminders on
     by itself once per device after sign-in (Android 13+ shows the system permission dialog once); after that only the
     account page turns them off or on, and turning them off is never undone automatically. The morning digest (10:00),
     the 20:00 card review (only with cards due), the Saturday report and the first-week nudges default to on
     (column defaults; the first reminder device of an account stores them, a saved choice is never changed).
     Browsers, the PWA and iPhone still need the user's tap: browsers forbid permission without one. Each Android
     schedule fetch is recorded in `local_reminder_devices` (build and times only, no device identifier); a device seen
     within 14 days counts as a reminder device, so the «turn on reminders» sheet and the informational SMS of 150
     skip it. The admin dashboard shows these devices by build.

181. **The Persian name for search (2026-11-20).** The owner searched Google for «پشتت گرم» and the site did not show;
     Search Console (through Windsor, last 28 days) had only 2 impressions for the whole site, and the words «پشتت گرم»
     appeared nowhere on it. The owner approved adding them («آره، بند ۱ رو انجام بده»). The visible brand stays
     `Poshtetgarm` (63); the Persian name «پشتت گرم» is added only where search engines and people searching need it: the
     home and about page title and description («Poshtetgarm (پشتت گرم)»), `alternateName` (`پشتت گرم`, `پشتت‌گرم` as Myket spells it, `پشتتگرم`) in
     the site's structured data (`apps/public/src/app/seo.ts`), and one line under the brand in the public footer.

182. **Public exercise pages for search (2026-11-20).** The owner approved («بله، بساز») a public page for every catalog
     exercise as the first SEO content, after the technical SEO was found sound but the site had only ~13 pages. The
     public site prerenders `/exercises` and `/exercises/<slug>` from `EXERCISE_CATALOG` (health contracts, the same
     catalog the api seeds): the steps, common mistakes, alternatives and one signup handoff to health, with HowTo JSON-LD;
     no intro text or slogans (166). The current video comes from the public `GET /api/health/exercise-videos`. A new
     catalog exercise needs its sitemap line (`exercise-catalog.spec.ts` checks it).
183. **Invite a friend, both get a week (2026-11-20).** The owner chose it over a daily streak and an Android widget
     («دعوت دوست رو بساز»). Every account has an eight-character code (`users.inviteCode`, made on first use, no
     look-alike characters; Persian digits, spaces and dashes are accepted when typed). The invite card on the home and
     billing pages shares a link to the public home page with `?ref=<code>`; the public site carries `ref` into its
     signup links and the customer app keeps it until the account signs in, then sends it (`ReferralCapture`). Because
     store installs lose the link, the shared text also carries the code, and a new account can type a friend's code
     on the card within `REFERRAL_ENTER_DAYS` (7) of signup. Once the invited account is confirmed and has a first real
     action (a task, a card, a review, a meal or a workout) within `REFERRAL_REWARD_DAYS` (30), both get one week of
     AI (`REFERRAL_INVITED` once, `REFERRAL_INVITER` per friend with `billing_rewards.key` = the friend's id, at most
     `REFERRAL_MAX_WEEKS` = 10), queued like the other earned weeks (108, 121). An account is invited once; its own
     code and mutual invitations are refused; attaching is throttled. `ReferralService` settles at once or in a
     10-minute sweep. This replaces the earlier analytics-only invite link on the home page.

184. **Error monitoring with GlitchTip (2026-11-20).** The owner asked how the app's errors are noticed («اگه روی یه دکمه
     کلیک کرد و چانک لود نشد…») and chose self-hosted GlitchTip («با GlitchTip»). GlitchTip runs on the server
     (`deploy/compose.yml` service `glitchtip`, one process on its own database in the shared Postgres, no Redis, 400 MB
     cap, 90-day retention), listens only on `127.0.0.1:4340` and is reached through `ssh -L 4340:127.0.0.1:4340
flashcard`; `deploy/release.sh` starts it only when `GLITCHTIP_SECRET_KEY` is in `compose.env` and never lets it
     fail a release. The api (`apps/api/src/monitor`) reports 5xx and unexpected errors through a global filter and
     takes browser errors at `POST /api/monitor/errors` (public, throttled, Zod `clientErrorBatchSchema`); both go to
     GlitchTip's store endpoint using `GLITCHTIP_DSN` (empty = log only; the api needs no Sentry SDK). The customer and
     admin apps use `provideErrorMonitor(app)` (`libs/web/shared`): an `ErrorHandler` that queues reports in
     localStorage while offline, drops repeats, marks failed chunks (`kind: 'chunk'`) and shows a «تلاش دوباره»
     toast for them. Reports carry only the message, stack, route path (no query), app version, client kind and
     online state, plus the user id on the server side: never task, health or account content (78). The public
     site reports too (`provideErrorMonitor('public')`). The first time a problem is seen in a day (at most 5 an
     hour) the api tells every ADMIN account with a linked Telegram chat (`MonitorService.announce`; it works even
     before GlitchTip is set up). Not covered: native Android crashes, silent logic failures, and a dead server
     (GlitchTip is on it): a monitor from outside is a separate step. The server cannot pull from Docker Hub (403), so the manual `GlitchTip` workflow copies the image to GHCR and starts it on the runner. Setup: `deploy/README.fa.md` «پایش خطا».

185. **GlitchTip dashboard on `https://monitor.poshtetgarm.ir` (2026-11-20).** The owner asked for a subdomain for the GlitchTip dashboard («ساب دامین میخوام») instead of SSH-tunnel-only access (updating 184's access note). `monitor.poshtetgarm.ir` points to the server (DNS-only A record in Cloudflare, Let's Encrypt TLS, host nginx with `X-Robots-Tag: noindex, nofollow` proxying to `127.0.0.1:4340`). `deploy/compose.yml` sets `GLITCHTIP_DOMAIN: https://monitor.poshtetgarm.ir` and `ALLOWED_HOSTS: monitor.poshtetgarm.ir,localhost,127.0.0.1`, while public registration/org creation stay disabled and the API still sends events over loopback `127.0.0.1:4340`.

186. **Error alerts go to the dev Telegram bot only (2026-11-20).** The owner asked that error alerts go to `poshtetgarm_develop_bot` rather than the customer bot `poshtetgarm_bot` (updating 184's Telegram alert bot). `MonitorService` uses `MONITOR_TELEGRAM_BOT_TOKEN` (never falling back to `TELEGRAM_BOT_TOKEN`), targeting `MONITOR_TELEGRAM_CHAT_ID` (comma-separated, optional) or `ADMIN` users' `telegramLink.chatId`.

187. **Publish the «با یه جمله ۲» Reel (2026-11-20).** The owner approved the edited planner draft («خوبه»), the revised
     caption, and said «پابلیش کن». This authorizes that one 23.2-second Reel with that caption on @poshtetgarm
     Instagram, hosted in the Drive folder `ywa` as 164; the owner then asked «تو کانال تلگرام هم بذارش», so it also goes to
     the @poshtetgarm Telegram channel. That file was silent until the end card; the owner deleted both posts and, after
     the rebuild with sound, said «بله، منتشر کن», which covers republishing the version with sound in both places; it is not standing authorization for future posts.
     Evidence lives in the growth roadmap.

188. **Pull-to-refresh on the customer pages (2026-11-20).** An Android user logged a meal with the assistant and the
     calories still showed zero until they switched tabs, and asked for pull-to-refresh («پول تو رفرش بزار»), and the
     owner approved the custom component («Yes, build it»). In the customer layout `aio-pull-refresh` wraps the routed
     page: pulling down at the top of home, planner, health, English, expenses or the account page recreates the
     page's router outlet (`pageKey`), so its data loads again while the shell, header and assistant stay; the app is
     never reloaded. It never starts while the page or an inner list is scrolled, a sheet or dialog is open, the
     keyboard is up (`AioKeyboard`, `html[data-keyboard=open]`) or a flashcard review owns the screen, and a sideways
     swipe cancels it. While it is mounted Chrome's own whole-page pull-reload is off (`overscroll-behavior-y:
contain`). Works on the web, the PWA and the current Android shell without a new build.

189. **Clear Telegram and Instagram weeks (2026-11-20).** An Android user's friend could not find the official accounts, did not know what happened after sending a username, saw the link disappear once the request was pending, and got no message after joining Telegram. The owner chose all four fixes («هر ۴ تا»). Both the subscription page and the in-app sheet use `customer-social-reward` (`apps/customer/src/app/billing/social-reward.ts`). The official address (`@poshtetgarm`) and its link stay visible in every state. Each state says what happens next, and the pending card shows the username that was sent. A granted week (by support or by the bot) creates the in-app notice `reward:<campaign>` and a message from `@poshtetgarm_bot` to a linked account (`BillingService.onRewardGranted`). For an account linked to the bot, the Telegram week is checked automatically with the channel check of 170 (`TelegramService.claimChannelWeek`, `POST /api/telegram/reward`, and also right after linking). It is granted only on a definite membership: an unreadable channel falls back to the username request. Instagram stays a manual check. This refines 108.

190. **Settings in tabs (2026-11-20).** The owner: «رابط کاربری ستینگ رو هم بهبود بده خیلی اسکرول داره». The account page (`web-account-page`) is split into Spartan tabs: «حساب» (name, phone, email, password, language), «اشتراک» (subscription and enabled sections; customer app only), «اعلان‌ها» (push and weekly report) and «اتصال‌ها» (Telegram bot, ChatGPT/Claude). A link to a section (`/account#weekly-progress`, `#telegram`, `#enabled-applets`) opens that section's tab (`accountTab`).

191. **Assistant tokens: section tools, cheap cache hits, higher chat limits (2026-11-20).** A friend of the owner used
     up a trial's whole day with one assistant message: each model call was ~45k tokens because all ~145 tools went
     with every step. The owner chose both fixes («جفتش») and «سقف رو هم بالاتر ببر». The assistant sends only the tools
     of the current screen's section, of the sections the message mentions (`SECTION_WORDS`) and of those the previous
     reply used (all of them on home when nothing matches); the assistant-only `load_tools` adds other sections when
     the model needs them. Prompt-cache hits count `AI_QUOTA_CACHED_WEIGHT` (0.1) toward the chat quota
     (`chatQuotaUnits`; cost reports still use real prices). Default daily chat limits: trial and earned 400k, paid
     1M. Limits saved in `/admin/ai` still override them. When a trial or earned-week account reaches the daily limit
     (owner: «اگه کاربر آزمایشی سقف رو زد میتونیم بهش باتم شیت خرید بدیم»), the 429 `AI_QUOTA_REACHED` carries
     `upgrade: true` and the customer app opens the shared plan sheet (`AiPaywall`, reason `quota`) with a line that a
     plan has a higher limit; paid accounts only see the message.

192. **Outside uptime monitor and native shell error reporting (2026-11-21).** Closes the two monitoring gaps noted in 184. (a) **Outside uptime monitor** (`deploy/uptime-monitor`, Cloudflare Worker `poshtetgarm-uptime-monitor`,
     `*/5 * * * *`, KV `STATE`, no public HTTP route): probes `/api/health`, `/` and `/app/` from outside Iran (one
     retry per check), alerts the dev Telegram bot (186, secrets `BOT_TOKEN` and `CHAT_ID`) after 2 consecutive failed
     rounds, reminds hourly while down, and sends a recovery message with duration. (b) **Native shell errors**:
     `clientErrorSchema` accepts `app: 'native'`, `MonitorService` parses Dart stack frames (`platform: 'dart'`), and
     the Flutter shell (`native/poshtetgarm/lib/error_report.dart`, wired in `main.dart`) forwards `FlutterError`,
     `PlatformDispatcher` and main-frame `WebResourceError` failures (with offline queue/retry, deduplication, and
     query-string stripping) to `POST /api/monitor/errors`. Takes effect in the next native shell build.

193. **Reusable Google Colab infrastructure (2026-11-21).** The owner wants heavy AI/media/batch workloads (such as TTS batch generation, Whisper subtitles, video processing, and model evaluation) to run on Google Colab rather than downloading large models onto the local laptop. The shared Colab runner lives in `tools/colab/`: a single reusable notebook (`tools/colab/runner.ipynb`, with optional Google Drive cache at `/content/drive/MyDrive/poshtetgarm-colab/`), versioned CLI job scripts in `tools/colab/jobs/` (`_template.py`, `kokoro_tts.py`, standard `--input`/`--output`/`--cache-dir` contract), and repo exporters such as `tools/colab/export-starter-tts-input.mjs`. Colab is for offline/batch jobs and temporary dev testing only, never 24/7 production services.

194. **Private standalone VPN for invited customers (2026-11-21).** The owner wants VPN managed by a
     separately runnable service that Poshtetgarm calls. Admins mark a customer «آشنا». Only a linked,
     paid customer with that flag sees «وی‌پی‌ان من», in the Telegram bot only. A paid month grants
     50 GB, so three months grant 150 GB. Expiration follows paid access and revoking the flag
     disables the assigned VPN client. No customer app or public listing exposes VPN access.

195. **VPN invitations require active paid access (2026-11-21).** The owner asked that the «آشنا»
     checkbox can only be enabled for customers with an active purchased subscription. Enforce this
     in the admin API as well as the checkbox. The invitation expires with its paid period. An early
     renewal keeps it and a purchase after a lapse requires a fresh invitation. This refines 194.

196. **Copy VPN configuration in Telegram (2026-11-21).** The owner wants recipients to copy their
     VPN configuration directly from the bot message. Use Telegram's clipboard button when it fits
     and format the complete link as code so longer configurations remain copyable.

197. **Search and filter on admin users (2026-11-21).** The owner asked «برای کاربران هم سرچ و فیلتر
     بذار». `GET /api/admin/users` (`adminUsersQuerySchema`) and the admin Users page (`/users`)
     support searching by name, email or phone (including Persian/Arabic digits and `09…` → `+989…`)
     and filtering by role (`CUSTOMER`, `ADMIN`) and status (`paid`, `free`, `vpn_friend`,
     `vpn_eligible`, `telegram`).

198. **Ready shadowing dialogues with usage events (2026-11-21).** The owner asked for ready conversations for every
     level in the shadowing practice («۱و ۲ برای هر سطح چنتایی بساز و روشون ایونت بذار که اگه دارن استفاده میشن
     بیشترشون کنیم»). `DIALOGUE_LIBRARY` (english contracts) holds at least three dialogues per level A1, A2, B1, B2;
     the first speaker is a woman (`primary` voice), the second a man (`secondary`), alternating. Their audio is made
     once with Kokoro on Colab (`tools/colab/jobs/dialogue_tts.py`, directive 193) and served from
     `libs/applets/english-learning/api/assets/dialogue-tts` (`SpeechService`, `STATIC`), so playing them needs no AI
     access and costs nothing. Opening and finishing one is recorded in `english_dialogue_events` (`OPEN`, `FINISH`
     with the session score) and shown per dialogue in `/admin/content`, staff excluded; write more dialogues for the
     levels and topics that are used. Roadmap: `docs/roadmaps/aio-english-dialogues-v1.md`.

199. **Superseded by 209 (2026-11-28; Myket gets all Telegram features on parity with other clients).** _Original (2026-11-23):_
     Myket rejected release 1.0.7 over the account section's Telegram bot referral and changelog mention, so
     `PoshtetgarmStore/myket` clients temporarily hid Telegram (`TelegramService`, `BillingService.rewardOffers`,
     `InAppPrompts`) until the owner reversed this rule in 209.

200. **Muse (Meta AI) is an MCP client too (2026-11-23).** The owner asked to connect his own Muse to the
     Poshtetgarm MCP server («این رو هم نصب کن برای اپ خودمه») and then to fix the connection error himself
     («خودت انجام بده»). Muse's OAuth callback host `agent.meta.ai` is in `DEFAULT_REDIRECT_HOSTS`
     (`apps/api/src/mcp/mcp-auth.service.ts`), extending directive 106: dynamic registration from
     `https://agent.meta.ai/api/hatch/oauth/callback` is accepted like ChatGPT's and Claude's. This is a
     permanent supported client, not a one-off allowance; do not remove the host.

201. **Build and publish the «کمتر از یک ماه» build-in-public Reel, and post both recent Reels to Telegram (2026-11-23).**
     To break the pattern of previous Reels, the owner picked idea 1 («1», the build-in-public story: 25 days, 583
     commits, 92k+ lines of code, 80 commits in one day, 198 rules in `AGENTS.md`, real app montage, live Cafe Bazaar
     and Myket listings, and a terminal end card teasing episode 2), instructed «همه چی رو خودت بساز» (rendered locally
     with Playwright + ffmpeg and male Persian `Charon` voice-over verified with ElevenLabs Scribe, zero generation
     credits spent), and after reviewing the 24.0-second draft instructed «اوکی پابلیش کن» and then «اره قبلی رو هم تو
     تلگرام نذاشتی». This authorizes publishing `poshtetgarm-build-in-public-reel.mp4` (hosted in the `ywa` Drive folder
     as 164) on `@poshtetgarm` Instagram and `@poshtetgarm` Telegram, plus posting the previous workout-alternatives
     Reel (`poshtetgarm-workout-alternatives-reel.mp4`) to `@poshtetgarm` Telegram; it is not standing authorization for
     future posts. Evidence lives in `docs/roadmaps/aio-growth-v1.md`.

202. **Rotated `@poshtetgarm_bot` Telegram token (2026-11-23).** The owner supplied a new BotFather token for the
     customer bot `@poshtetgarm_bot` (bot ID `9298989399`). Following directive 169, `TELEGRAM_BOT_TOKEN` in the
     server's `/opt/all-in-one/shared/.env` was updated over `ssh flashcard` (backup taken, `0600 recall-deploy:recall-deploy`
     preserved, secret never committed), the webhook was re-registered on `https://poshtetgarm-telegram-relay.memnpe.workers.dev/webhook`
     with `TELEGRAM_WEBHOOK_SECRET`, and the live API container was restarted cleanly and verified healthy. Local `.env`
     keeps `@poshtetgarm_develop_bot` for channel publishing.

203. **Android update notice per store, Bazaar first (2026-11-23).** Store users never saw the update notice: requests
     through the service worker lose the shell's user agent, so the customer app sends the shell markers in
     `X-Aio-Shell` and the api reads them with `withShellMarkers`. Every server check of the store build (in-app
     notices, local reminder devices, store billing) reads `@ShellUserAgent()`
     (`apps/api/src/shell-user-agent.ts`), never `@Headers('user-agent')` alone. The owner asked to send the update notice to Myket
     users only once Myket publishes the version («بازار منتشر شده ولی مایکت هنوز در انتظاره»، «اول بازار») and not to
     hand Myket users our own APK: `ANDROID_SHELL_LATEST_VERSION_<BAZAAR|MYKET|DIRECT_APK>` overrides the shared value per
     build, and a non-SemVer value such as `off` holds that build's notice back until its store has the version.

204. **Deepgram EU endpoint (`api.eu.deepgram.com`), V2Ray proxy for ElevenLabs fallback, service-specific AI errors, and periodic AI endpoint healthcheck (2026-11-24).**
     After a `502 BadGatewayException: سرویس هوش مصنوعی در دسترس نیست.` on `/api/english/speech`, checking the production
     server showed that all four US Deepgram PoPs (`sac1`, `sv1`, `va1`, `md1`) time out from the Iranian server's network
     (`md1` worked briefly overnight and then timed out as well), whereas Deepgram's European endpoint
     `https://api.eu.deepgram.com` (AWS Frankfurt) connects in ~140 ms with a certificate for `api.eu.deepgram.com`. With the
     owner's approval («بله», «۱و ۲ ر. انجام بده», and «۲»): (a) `ttsUrl` and `sttUrl` in `managed_ai_configuration` and the
     two Deepgram rows in `managed_ai_presets` on `flashcard` were updated to `https://api.eu.deepgram.com/` (`/etc/hosts`
     restored to clean state, live TTS and STT verified 200 OK inside `all-in-one-api-a-1`); (b) the owner-supplied V2Ray
     VLESS configuration was installed into `/usr/local/etc/v2ray/config.json` with HTTP proxy on `127.0.0.1:7890` and SOCKS on
     `127.0.0.1:7891`, `v2ray.service` was enabled and started, ElevenLabs TTS and STT were verified 200 OK through
     `http://127.0.0.1:7890`, and the ElevenLabs presets were set as `fallbacks.tts` and `fallbacks.stt`; (c) `AiSettingsService.applyPreset`
     automatically promotes the previously active preset of that service to `fallbacks[kind]` when switching primary presets in
     `/admin/ai`; (d) `AiGateway` names the specific service (`سرویس گفتگو`, `سرویس متن به گفتار`, `سرویس گفتار به متن` via
     `AI_SERVICE_NAMES`) on unconfigured/network errors instead of a generic message; and (e) `AiHealthMonitorService`
     (`apps/api/src/monitor/ai-health-monitor.service.ts`) probes configured AI endpoints every 15 minutes with zero-cost
     `HEAD` requests (one retry, any status `< 500` healthy) and alerts `MonitorService` (`poshtetgarm_develop_bot` +
     GlitchTip) before a customer hits an unreachable upstream, clearing the alert fingerprint on recovery.

205. **Stop terminal/faceless Reels; publish the English smart-flashcard Reel at ~10:00 morning to isolate content vs timing, and build Reels 2 and 3 (2026-11-24).**
     After the terminal-led build-in-public Reel (`DgE3MizlDSL`, published 2026-11-23 11:08 Tehran) stalled at 10 views /
     5 reach (not distributed to non-followers despite 10.4 s average watch time and 42.9% skip rate), the owner picked
     idea 1 («۱», English smart flashcard & SM-2 review with Amir's human face in the first 3 s), asked to build ideas 2
     (daily expenses in one sentence) and 3 (Iranian home-cooked food calories in one sentence) for tomorrow and the day
     after («۲و ۳ رو هم بساز واسه فردا و پس فردا»), and instructed «الان پابلیش کن ک ببینیم مشکل از محتوا بوده یا تایم یا
     دوتاش» to publish Reel 1 immediately in the morning (~09:59 Tehran) as a controlled test of human-face/problem-led
     content at the same morning window. This authorizes publishing `poshtetgarm-english-flashcard-reel.mp4` (hosted in
     the `ywa` Drive folder as 164) on `@poshtetgarm` Instagram and `@poshtetgarm` Telegram only; it is not standing
     authorization for future posts (Reels 2 and 3 still wait for the owner's publish word). Evidence lives in
     `docs/roadmaps/aio-growth-v1.md`.

206. **Poshtetgarm team pull requests go to Technical Lead (2026-11-25).**
     The owner delegated merge approval for the team's PRs to Technical Lead in the Poshtetgarm channel. The team
     uses feature PRs and submits each one to Technical Lead with the task ID, PR link and test evidence.
     Technical Lead records approval for the reviewed revision after independent code review, QA and applicable
     CI checks pass. If merging triggers production deployment, obtain the owner's explicit deployment approval
     before merging. This supersedes directive 16 for the Poshtetgarm team's PR workflow.
     **The per-release approval requirement is superseded by 207.**

207. **Routine Poshtetgarm releases follow approved master merges (2026-11-25).**
     The owner grants standing approval for routine automatic production deployment through existing CI/CD
     following a Technical Lead-approved team PR merge into master. Changes to release controls and production
     operations outside that path require their own approval. This supersedes the per-release approval
     requirement in directive 206 and applies to the approved PR merge and its automatic release.

208. **Route standalone VPN panel requests through the local V2Ray tunnel (2026-11-25).**
     When the Telegram bot returned «وی‌پی‌ان موقتاً در دسترس نیست» (`VPN account reconciliation failed`),
     direct TCP from `flashcard` to the 3x-ui panel (`back.poshtetgarm.ir:3398` on `vpn`) was taking ~5 s for
     the TLS handshake alone due to international packet loss, exceeding `apps/vpn`'s 4 s timeout while the
     tunneled paths (`127.0.0.1:7890` V2Ray proxy and `:2053` KCP+FEC client tunnel) responded in ~160–514 ms.
     With the owner's approval («اوکی»), `deploy/vpn.compose.yml` sets `NODE_USE_ENV_PROXY=1`,
     `HTTPS_PROXY=${VPN_PANEL_PROXY:-http://127.0.0.1:7890}` and `NO_PROXY=127.0.0.1,localhost`,
     `apps/vpn/src/app/app.service.ts` raises the panel request timeout to 10 s, and `all-in-one-vpn-vpn-1` on
     `flashcard` was recreated with those proxy settings and verified reconciling all three invited accounts in
     ~0.7 s total without errors.

209. **Myket gets all Telegram features on parity with other clients (2026-11-28).**
     The owner reversed directive 199 in the Poshtetgarm channel (message `850ef1fa-42e5-40b4-8a13-b5e765731efb`,
     «تو مایکت نیاز نیس پنهان باشه. کل محدودیت های مایکت رو بردار»): clients carrying `PoshtetgarmStore/myket` in
     their user agent get the same Telegram features as Cafe Bazaar, direct APK and web clients (`TelegramService.status`,
     `createLink`, `claimChannelWeek`, the `TELEGRAM_JOIN` reward offer and request in `BillingService`, the Telegram
     in-app prompt in `InAppPrompts`, the review-end and notification-failure `TelegramOffer`, and the account Telegram
     section), and Myket release changelogs may mention Telegram again. Myket in-app store billing (directive 120) and
     per-store Android update notices (directive 203) remain unchanged.

210. **New informational SMS use plain-text SMS, no new pattern (2026-12-06).**
     The owner approved (via Project Manager, task PG-032) that new SMS notice features in Poshtetgarm no longer
     need a new Faraz pattern defined or approved. They send plain text through `SmsService.sendText` /
     `notifyText` (`@all-in-one/api/auth`) on Faraz's `POST /ws/v1/sms/simple` (`FARAZ_SIMPLE_API`, the Gam
     project's payload: `text`, `line_number`, `recipients`, `number_format: 'english'`, `schedule: null`; success
     is a 2xx with `status: 'success'`). The line is `FARAZ_SMS_SIMPLE_SENDER`, else `FARAZ_SMS_SENDER`, else
     `3000505`; a dedicated line is preferred because service lines refuse repeated or code-like texts. Digits are
     made Latin, recipients take the local `09…` form, empty texts are never sent, and the key, number and text are
     never logged. Existing pattern flows (`send` / `notify`: OTP, password, subscription) stay as they are.

211. **Remove the password-changed SMS notification flow (2026-12-07).**
     The owner approved (Poshtetgarm channel, task PG-034) deleting the Faraz `PASSWORD_CHANGED` pattern
     (`t7D480PuMg`) and removing the password-changed SMS notification flow from the app so the 4th Faraz pattern
     slot is free for the four rewritten informational notices (`ACCOUNT_READY`, `FIRST_STEP`, `DAILY_SUMMARY`,
     `TRIAL_ENDING`) without «لغو۱۱». Password change and password reset themselves (and email security notices)
     stay intact; only the post-change SMS notice is removed.

212. **Route Noche Chand (چند) and Bonbast (بن‌بست) price traffic through the local proxy (2026-12-11).**
     The owner requested proxying these two sources (PG-058, channel message `6b7b3e0e-8ff5-4b8f-9f2b-932c17602efb`)
     and clarified that Chand is distinct from AlanChand (`ccacd1cb-390a-4441-9692-f0f902661d39`). Bonbast uses
     the local HTTP proxy with no direct fallback or logging of its proxy endpoint or credentials. AlanChand,
     TGJU and PriceToDay connect directly. Route any future server-side Chand rate feed through that same proxy.
     The public Chand website supplies an app link only. `NOCHE_PROXY_URL` defaults to the local proxy in production
     Compose and falls back to `SMTP_PROXY_URL` when unset in the API.
     _(Chand part superseded by 214; Bonbast proxy routing stays intact.)_

213. **Noche keeps Chand and AlanChand as separate price sources (2026-12-11).**
     The owner clarified that «چند» is distinct from «الان چند» (PG-059). Preserve the saved AlanChand ID
     and label it «الان چند». Use only a verified quote feed for «چند»; the official Chand app link can
     be listed independently until a feed is available. If a source reports only a trading date, do not
     display an inferred clock time. Mark fetch time separately from the source's update time.
     _(Chand source entry superseded by 214; AlanChand and timestamp rules stay intact.)_

214. **Remove Chand (چند) from Noche price sources and keep AlanChand (الان چند) (2026-12-11).**
     The owner decided (PG-061, channel message `db73e8ed-8469-4ab3-b52f-6b7308685198`, «الان چند رو نگه دار چند رو حذف کن»)
     to keep «الان چند» (`alanchand`, direct connection) and remove «چند» (`chand`, its official link and proxy
     condition) from Noche's built-in source catalog, UI options and config comments. Stored user prefs/cards
     referencing `chand` migrate on read to `alanchand` (or default `tgju` for assets AlanChand does not quote)
     without breaking other saved cards or sources. Bonbast and its local proxy (`NOCHE_PROXY_URL`) stay unchanged.
