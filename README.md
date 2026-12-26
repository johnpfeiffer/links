
An index of great learning resources - applicable for career development in software and engineering leadership.

[![CircleCI](https://dl.circleci.com/status-badge/img/gh/johnpfeiffer/links-app/tree/main.svg?style=svg)](https://dl.circleci.com/status-badge/redirect/gh/johnpfeiffer/links-app/tree/main)

# File Layout

- `KERNEL/`: human only authoring of invariants and requirements
- `cloud-deploy.sh`: deploys the `app/` directory to the hosting repo.
- `app/`: the deployable application (see below).

## App Directory (`app/`)

- `index.html`: HTML entry point.
- `package.json`: dependencies and scripts.
- `vite.config.js`: Vite build configuration.
- `src/index.tsx`: app entry point (mounts React).
- `src/App.tsx`: router + theme; wires the top-level routes.
- `src/components/`: UI modules (e.g., `HomePage.tsx`, `SourcesPage.tsx`, `LinksSection.tsx`).
- `src/lib/`: app helpers (`parseUrlPath`).
- `src/models/`: data models and collection helpers (`tag.js`, `tags.js`, `link.js`, `links.js`).
- `src/content/`: JSON-LD data sources loaded at runtime.
- Recommendations: Links View route `/_chat` or `/:app/_chat`; users choose the existing LLM route `POST /links/chat` or Jev via `POST /api/decisions`.
- Labeller: the unlisted `/links/_label` React page accepts one Link as JSON and calls the generic `POST /api/decisions` Jev gateway. The scoring model lives in `src/models/label.ts`.

## Content Schema

This application loads the `favorites` JSON-LD files from GitHub and falls back to the bundled copies when remote loading fails.

Each `src/content/*.jsonld` file is a schema.org `ItemList`. Its entries use schema.org field names throughout loading, the internal model, and rendering:

```json
{
  "@context": "https://schema.org",
  "@type": "ItemList",
  "name": "AI",
  "itemListElement": [
    {
      "@type": "PodcastEpisode",
      "name": "Lex Fridman: Gustav Soderstrom on AI in Spotify Music",
      "url": "https://lexfridman.com/gustav-soderstrom/",
      "datePublished": "2019-07-29",
      "keywords": [
        "AI",
        "Machine Learning",
        "Podcast"
      ]
    }
  ]
}
```

An entry may also provide `@id`, `description`, and `archivedAt`. The internal `Link` model uses `id`, `url`, `name`, `description`, `keywords`, `datePublished`, and `archivedAt`; `createdAt` remains ingest metadata.

## Development

```bash
cd app
npm install
npm run dev
```

## Testing

```bash
cd app
npm test
npm run typecheck
npm run build
# Or run all three gates:
npm run check
```

Also see <https://blog.john-pfeiffer.com/ai-opportunities-need-improved-spec-driven-development-with-tla/>

## Application Flow

```mermaid
flowchart TD
  A[index.jsx<br/>createRoot] --> B[App.jsx<br/>ThemeProvider and RouterProvider]
  B --> C[createBrowserRouter<br/>root loader + nested routes]
  C --> D[linksRootLoader<br/>defer Link.loadAll]
  D --> E[Link.loadAll<br/>remote or bundled JSON-LD]
  E --> F[Normalize links<br/>Tag.fromLabel]
  C --> G[HomePage.jsx or SourcesPage.jsx]
  G --> H[useRouteLoaderData]
  H --> I[Await and Suspense]
  I --> J[AllTagsSection<br/>tag list]
  I --> K[LinksSection<br/>filters and count]
  K --> L[LinksList<br/>render items]
  G --> M[Ask for Recommendations]
  M --> P[ChatPage.jsx<br/>recommendations route]
  P --> N[recommendation model helper<br/>shared bounded candidates]
  N --> O[Ask LLM<br/>POST /links/chat]
  N --> Q[Ask Jev<br/>POST /api/decisions]
  O --> R[Validate ids against loaded links]
  Q --> R
  C --> S[Unlisted LabelPage route]
  S --> T[Labeller model<br/>Score questions]
  T --> Q
```

See `architecture.md` for the chat recommendations system and user journey diagrams.

The browser never sends provider credentials or a Jev model; the deployment gateway selects the configured Decisions model. The Jev request uses the gateway's native Choice contract with no more than `255` options, including `none_of_the_above`. Links accepts only a typed Choice answer and recommends at most three canonical links whose probabilities beat the no-match option. Both engines count successful grounded answers toward the same three-answer session limit, while failures and Jev's no-match result do not.

## Labeller page

Open `/links/_label` directly (or `/_label` when running Links at the site root). The route is intentionally absent from application navigation. Paste a complete Link JSON object with a `url` and `name` or `title`. Optionally enter comma-separated canonical tag slugs; leaving them blank scores every tag derived from the currently loaded Links. The page shows each tag's zero-based Jev Score from 0 (unrelated) to 3 (central), confidence, and whether the Link currently has that tag. It does not change Links or tags.

The browser batches Score questions and calls the monolith's generic `POST /api/decisions` endpoint; the monolith continues to own provider credentials and has no Labeller-specific logic. An unlisted route is discoverable in the browser bundle and does not prevent abuse. Protect the generic Decisions endpoint with server-side access controls or rate limits if abuse prevention is required.

## Summary

Links offers separate, grounded “Ask LLM” and “Ask Jev” recommendation paths.
