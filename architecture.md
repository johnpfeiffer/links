# Architecture

This document records derived implementation facts. `/KERNEL/` remains the authority.

## Material UI runtime

`@mui/material` and `@mui/icons-material` are pinned together at `9.4.0` in
`app/package.json`. The lockfile resolves the MUI system, styling engine, theme,
types, and utilities to `9.4.0`, with `react-is` matching React `19.2.8`.
Emotion remains the styling engine. `App` supplies the shared `ThemeProvider`
and `CssBaseline`; pages use `sx` for layout and the chat input uses
`slotProps.htmlInput` for its character limit. No component API changes were
needed to complete the 9.2-to-9.4 dependency update.

Validation on 2026-09-21: `rtk npm run check` passed strict typechecking,
all 93 tests across 17 files, and the Vite production build. Integration tests
cover provider selection, grounded response rendering, the combined
three-answer limit, no-match handling, and pending-request controls with mocked
API responses.

The build retains its existing warning for the approximately 532 kB main chunk.
`npm audit` reports two moderate vulnerable packages in React Router, outside
the MUI dependency graph; these remain a separate router upgrade follow-up.

## System Design

```mermaid
flowchart TD
  User["User opens recommendations"] --> Home["HomePage<br/>Links View"]
  User --> Footer["Global Footer<br/>built-by + LinkedIn/GitHub source links"]
  Home --> UI["React ChatPage<br/>/_chat or /:app/_chat"]
  UI --> Loader["Root loader<br/>Link.loadAll"]
  Loader --> Links["Existing normalized links"]
  UI --> Candidates["Shared bounded candidates<br/>local word-overlap ordering"]
  Candidates --> LLM["Ask LLM<br/>POST /links/chat"]
  Candidates --> Jev["Ask Jev<br/>POST /api/decisions"]
  LLM --> Gemini["Existing Gemini provider"]
  Jev --> Decision["OpenRouter Decisions<br/>environment-selected Jev model"]
  Gemini --> Parser["parseChatRecommendations"]
  Decision --> Parser2["parseJevRecommendations<br/>rank probabilities"]
  Parser2 --> Validate["Resolve ids against existing links"]
  Parser --> Validate["Resolve ids against existing links"]
  Validate --> Render["Render only existing link attributes"]
```

Content loading: `Link.loadAll` fetches the five favorites JSON-LD files from
`raw.githubusercontent.com` (`main`) with the default HTTP cache mode, so GitHub's 5-minute
CDN TTL (`cache-control: max-age=300`) bounds content staleness. The bundled
`app/src/content/*.jsonld` copies are only an offline fallback and are refreshed manually
from the favorites repo.

## Type-Safety Gates

The application is authored in TypeScript with strict compiler settings in `app/tsconfig.json`.
Untrusted remote content and recommendation responses enter as `unknown` and are narrowed before use; static
types complement rather than replace those runtime checks.

```mermaid
flowchart LR
  Content["Remote or bundled JSON-LD"] --> Unknown["unknown input"]
  Api["LLM or Decisions API response"] --> Unknown
  Unknown --> Narrow["Runtime record checks"]
  Narrow --> Models["Typed Link / Tag / Chat contracts"]
  Models --> Ui["Typed React component props and state"]
  Models --> Tests["Vitest tests"]
  Ui --> Compile["tsc --project tsconfig.json"]
  Tests --> Check["npm run check"]
  Compile --> Check
  Check --> Build["Vite production build"]
```

The visible chat UI route is separate from both provider gateways. The UI is
reachable from the Links View at `/_chat` for a root-hosted app and
`/:app/_chat` for app-prefixed hosting, such as `/links/_chat`. The existing LLM
path remains `POST /links/chat`; the stateless Jev path is
`POST /api/decisions`.

## Chat Journey

```mermaid
sequenceDiagram
  participant User
  participant HomePage
  participant ChatPage
  participant LLM as POST /links/chat
  participant Decisions as POST /api/decisions
  participant Gemini
  participant Jev

  User->>HomePage: Click Ask for Recommendations
  HomePage-->>ChatPage: Navigate to /links/_chat
  User->>ChatPage: Enter link request
  ChatPage->>ChatPage: Order and bound loaded-link candidates
  alt User selects Ask LLM
    ChatPage->>LLM: Send existing JSON message
    LLM->>Gemini: Existing provider request
    Gemini-->>LLM: JSON recommendation text
    LLM-->>ChatPage: message and interaction id
  else User selects Ask Jev
    ChatPage->>Decisions: Send state and one Choice question
    Decisions->>Jev: Inject configured model and authorize
    Jev-->>Decisions: Structured probabilities
    Decisions-->>ChatPage: Structured provider response
  end
  ChatPage->>ChatPage: Resolve returned ids against loaded links
  ChatPage-->>User: Show newest grounded recommendations first
  ChatPage->>ChatPage: Disable after 3 recommendation answers
```

The Jev request keeps the user's input in `state.user_request` and creates one
`best_link` Choice. Criteria keys are canonical IDs from exactly the bounded
candidate subset used by the LLM prompt; values contain compact loaded title,
description, and tag data. The Choice contains at most `255` options including
the reserved `none_of_the_above` option, matching the native Decisions gateway
contract. Responses must contain a typed `answers.best_link` Choice with a
selected option and unit-interval probabilities. Links resolves probability
keys back to loaded records before applying policy, recommends at most three
canonical candidates whose probabilities beat `none_of_the_above`, and never
renders unknown, duplicate, zero-probability, or weaker-than-no-match entries.
A winning no-match option produces the informational “No strong match found”
state and does not consume a recommendation answer.

## Invariant Mapping

- `INV-017`: Chat renders only recommendations whose link ids resolve to currently loaded links. Unknown ids and duplicate ids inside a recommendation are dropped before display.
- `INV-018`: Chat displays `Recommendations used: N / 3` near the provider buttons and disables both after three successful recommendation answers across either engine. Failed requests and Jev no-match results do not increment the count.
- Requirements v7: The Links View exposes `Ask for Recommendations` below Sources navigation and routes users to `/:app/_chat`.
- Chat UI behavior: New recommendation answers are prepended above older answers so the newest response stays nearest the request controls.
- Provider selection does not change the state predicates for `INV-017` or `INV-018`, so no TLA+ predicate change is required.

## Labeller Page

The unlisted `/links/_label` React route accepts a pasted Link JSON object.
`src/models/label.ts` validates that input and builds one four-level Score
question for each selected tag. The catalog comes from `collectTags` on the
currently loaded Links, so it follows the remote content or bundled fallback.
The browser sends batches of 20 questions, with up to four requests in flight,
to the monolith's existing generic `POST /api/decisions` endpoint. The model
checks every answer before the page shows scores and current-tag membership.
No Links or tags are changed. The route has no navigation link, but its path
and the generic Decisions endpoint remain discoverable; hiding it is not an
access control.

```mermaid
sequenceDiagram
  participant Person
  participant Page as Links /links/_label
  participant Model as Links Labeller model
  participant API as Monolith /api/decisions
  participant Jev
  Person->>Page: Paste Link JSON and choose tags
  Page->>Model: Validate Link and score current catalog
  Model->>API: Batched native Score questions
  API->>Jev: Authenticated Decisions requests
  Jev-->>API: Scores and probabilities
  API-->>Model: Native Score answers
  Model-->>Page: Validated scores and current-tag membership
  Page-->>Person: Read-only score table
```

## Shared Tag Filtering

`TagsMenu` is the shared presentation boundary for tag discovery, active-filter removal,
and the exact filtered-link count. `LinksSection` configures it for the `tags` namespace;
`SourcesPage` configures the same component for the `sources` namespace. Route construction
is centralized in `buildTagFilterPath` and `buildTagTogglePath`, so adding or removing a tag
keeps the user in the current view and preserves any application-name prefix.

```mermaid
flowchart LR
  Path["Current namespaced URL"] --> Parse["parseUrlPath"]
  Data["Loaded links"] --> Tags["collectTags"]
  Parse --> Selected["Resolve selected tag labels"]
  Tags --> Selected
  Data --> Filter["filterLinksByTags (AND)"]
  Selected --> Filter
  Selected --> Menu["Shared TagsMenu"]
  Tags --> Menu
  Filter --> Count["Showing N links"]
  Count --> Menu
  Menu --> Toggle["buildTagTogglePath"]
  Toggle --> TagsView["/tags/:tag*"]
  Toggle --> SourcesView["/sources/:tag*"]
```

### Tag-Filtering Journey

```mermaid
sequenceDiagram
  participant User
  participant Menu as TagsMenu
  participant Router
  participant View as Links or Sources View

  User->>Menu: Expand Show all tags
  Menu-->>User: Display every available tag
  User->>Menu: Select or unselect a tag
  Menu->>Router: Navigate within the current namespace
  Router->>View: Parse selected tag slugs
  View->>View: Filter links using AND semantics
  View-->>Menu: Render active tags and exact link count
```

This preserves `INV-006` through `INV-010`: selected tag slugs remain canonical and unique,
selection uses AND semantics, no selection includes every link, and both views display the
exact count of included links. The Sources View then derives its domain membership and counts
from that filtered set, preserving `INV-011` through `INV-013`.

## Date Sorting

`LinksSection` presents a compact standard-variant selector with newest-first and
oldest-first options. It defaults to newest first and delegates ordering to the
`sortLinksByDate` domain helper. Sorting uses `datePublished` (INV-014), never mutates
the filtered collection, keeps equal-date records stable, and places missing or invalid
dates last in both directions. Tag filtering still determines membership and counts before
sorting changes only presentation order.

```mermaid
flowchart LR
  Data["Loaded links"] --> Filter["filterLinksByTags"]
  Selected["Selected tags"] --> Filter
  Filter --> Sort["sortLinksByDate"]
  Control["Date newest or oldest"] --> Sort
  Sort --> List["LinksList"]
  Filter --> Count["Exact filtered count"]
```

### Date-Sorting Journey

```mermaid
sequenceDiagram
  participant User
  participant View as LinksSection
  participant Model as sortLinksByDate
  participant List as LinksList

  User->>View: Open Links View
  View->>Model: Sort filtered links newest first
  Model-->>List: Dated links, then undated links
  User->>View: Select Date: oldest first
  View->>Model: Sort the same filtered links ascending
  Model-->>List: Reordered links with stable ties
  List-->>User: Oldest dated links first, undated links last
```

## Global Footer

The footer is the shared `SiteFooter` from `johnutilsjs/ui`, rendered once in `App.tsx` (inside the `ThemeProvider`, after the `RouterProvider`) so it appears on every route. It shows a centered "Built by John Pfeiffer" line with LinkedIn and GitHub source-link icons; the app passes `repo="links"` so the GitHub link points at this repository. Covered by `app/src/components/siteFooter.test.tsx` (jsdom, `createRoot` + `act`).

## JSON-LD migration (requirements v9)

The content boundary reads the supplied compact schema.org `ItemList` profile.
`models/jsonld.ts` validates the schema.org fields `name`, `keywords`,
`datePublished`, and `archivedAt`, while optional `@id` supplies the internal id.
The same field names continue through the Link model and views without aliases.
Descriptions keep the existing name fallback and publication-year suffix. Missing
ids retain the existing generated-id behavior. The source files are never mutated.
The legacy JSON files remain as migration comparison fixtures; runtime loading
uses only JSON-LD. No schema type is added as an implicit tag.

Remote loading keeps the same GitHub location and HTTP cache policy, with `.jsonld`
extensions. A failed request or invalid ItemList triggers the complete bundled
fallback. Bundled files use Vite raw imports and explicit JSON parsing; invalid
bundled data fails visibly instead of silently returning an incomplete collection.
This adapter supports the supplied profile, not arbitrary JSON-LD expansion,
remote contexts, graph documents, or ListItem wrappers.

```mermaid
flowchart LR
  Remote[GitHub JSON-LD] --> Adapter[ItemList validation and field mapping]
  Remote -->|Request or content failure| Bundled[Bundled JSON-LD raw imports]
  Bundled --> Adapter
  Adapter --> Domain[Link model with schema.org field names]
  Domain --> Links[Links view]
  Domain --> Sources[Sources view]
  Domain --> Chat[Chat recommendations]
```

```mermaid
sequenceDiagram
  participant User
  participant Loader
  participant Model
  participant View
  User->>Loader: Open tags or sources route
  Loader->>Model: Adapt remote JSON-LD or bundled fallback
  Model-->>View: Normalized links and tags
  User->>View: Select tag filters
  View-->>User: Matching links or domain groups with counts
```

Migration validation: 605 records (AI 54, Business 36, Engineering 180,
History 50, People 285) compared exhaustively against the supplied legacy files.
Tests cover original field parity, all single-tag selections and their source
memberships/counts, alternate URL preservation, malformed content rejection,
offline fallback, remote caching, and existing UI integration behavior.
Reference: [schema.org ItemList](https://schema.org/ItemList).
