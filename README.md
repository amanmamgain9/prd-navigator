# PRD Navigator

A local Next.js tool for browsing Markdown PRDs as a linked product graph, previewing nearby mockups, and routing PRD questions or edits to a local Codex agent.

## Run

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

The app starts with the bundled `sample-prds` folder. In the settings strip, set:

- **Repo root**: the local repository Codex should run in.
- **PRD dir**: the Markdown folder relative to that repo, for example `docs/prd` or `prds`.

You can also seed defaults when starting the app:

```bash
PRD_REPO=/path/to/repo PRD_DIR=docs/prd npm run dev
```

## What It Does

- Scans Markdown files under the configured PRD directory.
- Resolves Markdown links, wiki links, backlinks, broken links, and orphan docs.
- Opens PRDs as browser-navigable pages with readable `?doc=prds/file.md` URLs.
- Shows a breadcrumb from the main PRD to the current document.
- Renders Markdown tables, code blocks, links, images, and embedded local HTML mockups.
- Supports per-document chat threads backed by local `codex exec`.
- Lets Codex answer questions or edit Markdown under the configured PRD folder.
- Exports every indexed Markdown file into one combined `.md` file.

## Mockups

Local HTML links embedded in Markdown are rendered as centered preview frames:

```md
HTML mockups:

- [Desktop](../../example/screen.html)
- [Mobile](../../example/screen-mobile.html)
```

Local image syntax is rendered inline:

```md
![Flow diagram](assets/flow.png)
```

## Codex Bridge

The browser never talks to Codex directly. It sends a request to the Next.js backend, and the backend runs local `codex exec` from the selected repo root.

Codex must be available on your `PATH`. For best results, the target repo should be a Git repository.

Chat is intentionally a single interface: Codex decides from your message whether to answer a question or make a PRD edit.

## Local State

Runtime settings are stored in `.prd-explorer/config.json`, which is ignored by Git. Chat drafts and the selected main PRD are stored in browser localStorage.
