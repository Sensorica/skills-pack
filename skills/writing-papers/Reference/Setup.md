# Optional Setup

Nothing here is required. The pipeline runs on a plain agent with web access, and a piece written without any of these tools follows the same rules. Each tool widens what the Research and FactCheck roles can reach. Set up only the ones the user's sources live in, and ask before installing anything.

Each tool is an MCP server: it is added to the agent's MCP configuration (in Cursor, Settings, then MCP) and then its tools appear in chat. Use the project's own README for the current install steps; the notes below say what each is for and the facts that trip people up.

## Reference manager: Zotero

Server: https://github.com/54yyyu/zotero-mcp (Python; installs with `uv` or `pip`).

For the Research role (finding and citing sources) and FactCheck (confirming a citation).

- Zotero must be running, with "Allow other applications on this computer to communicate with Zotero" ticked in Settings, Advanced.
- It can build a local semantic index of the library, so the agent finds papers by meaning and not only by keyword. The index needs a local embedding model and takes time on the first build.
- A group library and a personal library have different IDs. Configure both if you use both, and name which one in the brief: a collection that sits in the personal library will not be found by searching the group.
- The Sensorica group library is a shared knowledge commons for the network: https://www.zotero.org/groups/6418034/sensorica

Try it: "Search my Zotero library for articles about commons-based peer production", then ask the agent to put the best items, with citation information, into `research_log.md`.

## Google Drive

Server: https://github.com/piotr-agier/google-drive-mcp (Node 18 or later; OAuth 2.0).

For the Research role when notes, PDFs, Docs, Sheets or Slides live in Drive. It searches, reads, downloads, and can export a Doc as Markdown or a Sheet's rows.

- Needs a Google Cloud project with the Drive, Docs, Sheets and Slides APIs enabled, and OAuth credentials of type Desktop application (a client ID, no secret).
- First run opens a browser for sign-in and stores tokens locally. Point `GOOGLE_DRIVE_OAUTH_CREDENTIALS` at the downloaded keys file.

Pull what you need into `sources/` or the log as plain text, so it becomes a numbered Source rather than ambient context.

## MediaWiki

Server: https://github.com/ProfessionalWiki/MediaWiki-MCP-Server.

For the Research role when part of the knowledge base is a MediaWiki wiki (Wikipedia, or an organisation's own). It offers `get-page`, `search-page` and `get-category-members`, so an agent can walk a category and turn it into structured notes.

## A documentation index

Server: https://github.com/arabold/docs-mcp-server (Node 22 or later, or Docker).

For Research and FactCheck, when the piece discusses a specific library, framework, protocol or API, or when a wiki has been indexed locally. It scrapes documentation (sites, repositories, packages, local files) into a version-specific, searchable index, so a technical claim can be checked against the exact version's docs and not model memory.

- Tools: `scrape_docs` (index a library and version), `search_docs`, `list_libraries`, `find_version`, `refresh_version`, `remove_docs`, `fetch_url` (one page to Markdown, when a full index is not worth it).
- Check `list_libraries` before scraping again.
- In the Research role, index the docs, search them, and write the facts and exact wording into `research_log.md` with the doc URL as the Source. In FactCheck, search the docs for the relevant section and confirm the draft's claim matches before marking it Verified.
- Where the project keeps wiki indexes (for example OVN, P2P and Sensorica libraries), query them before asserting anything about those subjects, cite the URL a search returns, and say so when a library is down or still indexing instead of filling the gap from memory.

## Other tools the pipeline can use

- Browser access, for live pages and for checking web-facing content.
- A general research or paper-search skill, if the agent has one. Its report is raw input: transcribe its sources, quotes and facts into `research_log.md` (`Rules.md`, Precedence).
- A bias or AI-authorship check, as an extra pass in Review or Edit when framing or authorship style becomes a claim of the piece. Record the outcome in `review_notes.md` or `edit_notes.md`.
