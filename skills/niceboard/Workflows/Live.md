# Live

A board is live when the user can answer on it, press Send (or Ctrl+Shift+Enter), and the session that handed it over hears their answers without a paste, rebuilds the board with them folded in, and answers them on the page. The compiled `.html` stays the offline artefact: everything live is injected as the page is served, so a live board and its `file://` copy are the same file.

Every niceboard is live by default: a board handed over is served and watched, whatever skill made it, and the `file://` copy is the fallback for when the server cannot run.

Contract: `bun ../Tools/Live.ts` with no command prints it.

## What done looks like

- **Served on loopback.** `serve` runs in the background for the folder that holds the board, bound to `127.0.0.1` only, and the session knows its port. Loopback alone does not keep other sites out of a browser, so the server answers only a loopback `Host` and refuses any request carrying another site's `Origin`: a page they happen to visit cannot forge a `SEND`, and a rebinding DNS name cannot read the boards.
- **Handed over as the live URL, never `file://`.** One link, from `url`, so every answer lands in the page that can send it.
- **Watched, and seen to be watched.** A Monitor runs `tail` on the same folder and wakes the session on every `SEND` and `CHAT`. The page shows who is listening right now and since when, or that nobody is, and what the session is doing.
- **Every send folded and answered.** Each `SEND` is applied to the board source as the owning skill's "when answers come back" says, the board is rebuilt in place, and `say` puts one line on the page saying what was taken from it.
- **Stopped when the conversation ends.** The server and the Monitor do not outlive the session that started them.

## Commands

```bash
L=../Tools/Live.ts
bun $L serve <dir> [--port=4390]   # serve every board in dir; default dir .local/brainstorms, else .
bun $L url <dir> [<board>.html]    # the live address of the folder, or of one board
bun $L tail <dir> --board <board>.html [--as "<label>"] [--id <id>]   # one line per event of that board, for a Monitor; resumes where it stopped
bun $L taken <dir>/<board>.html <p...|d<N>> "<what I did>"   # what I did with a pin or card note they sent; the board marks it
bun $L say <dir>/<board>.html "<text>"   # my reply, in that board's Claude drawer; clears my status
bun $L status <dir>/<board>.html "<doing>"   # what I am working on, shown until my next say; no text clears it
```

`say`, `status` and `taken` take the board's page itself, `<dir>/<board>.html`; a folder or a `--board` flag is refused, because it once wrote the reply to a file no page reads and the user never saw it. **On a PR board, every chat reply links the code it names**: `[external-link.ts:28](#f=ui/src/lib/utils/external-link.ts:28)` opens a changed file at that line, `#r=<path>:<line>` any file of the repo; the drawer renders both as links that stay on the page.

`serve` is long-lived: start it with Bash `run_in_background`, then read the port back with `url` rather than assuming 4390, which another repo's server may already hold. A taken port makes `serve` exit with one line saying so; pass `--port=` to pick another. `url` pings the server before printing its address, so a server that died answers "not running" (and its stale `.live/server.json` is removed) instead of a dead link.

## The watch

Arm a Monitor on the tail, with the longest timeout, and re-arm it on expiry. Bind it to the board you handed over, which is the default way to watch one:

```bash
bun ../Tools/Live.ts tail <dir> --board <board>.html
```

`--board` is repeatable or a comma list (`--board a.html,b.html`), and the `.html` may be left off. A bound tail prints only the events of its boards and shows as listening on those boards only, so the dot and the drawer line on board A never show a session that only watches board B. A tail without `--board` watches the whole folder, as before, and counts as listening on every board.

**Every tail has its own mark and sees every event.** Marks live in `<dir>/.live/marks/<id>.mark`, one per tail, where the identity is `--id` when given, else the boards plus the `--as` label (the default label is the folder name and the short session id, which a restarted tail in the same session reproduces). Two sessions on one folder, or two tails on one board, never consume each other's events. Two sessions that share a folder name and no session id must tell themselves apart with `--as` or `--id`, or they share a mark.

Its lines:

| Line | Means |
|---|---|
| `LIVE <time> watching <dir> as <label>` | the tail started; nothing to do |
| `SEND <time> <board> <n> lines` | the user pressed Send on that board |
| `CHAT <time> <board> <n> lines [skill=<Name>]` | the user wrote in the Claude drawer: a general comment, answered with `say`; with `skill=<Name>` they asked for that skill (see Skills by `/`) |
| `MORE <line>` | one line of what they sent, the same markdown "copy my answers" produces, or their drawer message |

A send's `SEND` and `MORE` lines are written in one go, so they arrive as one notification holding the whole message. The latest send is also on disk as `<board>.answers.md`, and every send ever made is appended to `<board>.answers-log.md`; read the file when a notification looks cut.

**A restarted tail loses nothing and repeats nothing.** With the same identity it resumes from its own mark and prints only events after it, so a Monitor that expired while they were writing is re-armed and the send that landed in between arrives on the first poll. A tail with an identity new to the folder starts with what nobody has taken yet (a send no tail has drained, as the receipts say; an event without a `sent` time is dated by its `at`), not with the whole history, and when the folder still has the old shared `tail.mark` it starts from that. A tail started with no `--as`, no `--id` and no session id warns on stderr that its identity is shared; a `--board` naming a file not in the folder warns too. The old shared `tail.mark` is used only by callers that pass no identity.

## Who is listening

The bar gets no new text: it is already full on a board with many sections. Send carries a small dot, green when a session listens and a grey ring when none does, and the Claude tab in the bottom-right corner carries the same dot; the top of its drawer says who listens and since when, and opens on the detail (one line per listener: its label, short session id, the folder it was started from, when it started, its last beat). While a session listens, "copy my answers" is hidden, since Send carries the answers; when none does, it comes back as the fallback.

Each running tail writes `.live/listeners/<pid>.json` every 2 seconds and removes it on a clean stop (SIGTERM, SIGINT, SIGHUP). A tail that crashed, was killed hard or whose Monitor expired stops beating, and a beat older than 8 seconds (`STALE_MS`) counts as gone, so the page turns grey within about 11 seconds at worst and at once after a clean stop. A new tail removes beats that old before writing its own. The file holds the label, the short session id, the basename of the tail's working directory, the boards it is bound to (empty for a folder-wide tail) and two times; the endpoint returns those fields and nothing else, and `?f=<board>.html` narrows it to the tails bound to that board plus the folder-wide ones (the page always asks with its own board), behind the same `Host` and `Origin` guards as the rest of `/live/`.

**Name the tail.** `--as "<label>"` sets the line they read, for instance the task the session is on. Without it the label is the basename of the directory the tail was started from and the first 8 characters of `CLAUDE_CODE_SESSION_ID`, as in `myrepo · a9409a98`, which matches the session id Claude Code shows.

## Send and its receipt

The button reads `Send to Claude` with its shortcut, `Ctrl+Shift+Enter`, written on it. One press is one send: a held key's repeats are ignored, and the server drops a send whose text equals the board's last one within 5 seconds (it answers with the first send's time and `duplicate: true`). The button then reads `sent`, and `received by Claude` once a tail has drained the event: `drain` records the newest event it took per board, a `SEND` or a `CHAT`, in `.live/received/<board>.at` (one small file per board, so tails draining together never overwrite each other), which the page polls through `/live/received`. On receipt the page shows one toast and marks what the send carried as taken (next section); it removes nothing. A send or chat that fails is never quiet: a failed send turns the button to `not sent`, a failed chat keeps its text in the box, and a toast that stays thirty seconds says whether the server refused it (with its status), answered something unreadable, or is not answering, and says where their words still are, and a failed send shows "copy my answers" even while a session listens, until the next send succeeds. Every live board hot reloads: a rebuild is patched into the page in place when it can be, and otherwise the page reloads itself. That reload waits only for what it would lose: typing in the last five seconds, a draft in the drawer's chat, or a drawing in progress. A box that merely has focus does not hold it back, since the board keeps what they type as they type it (it used to, and the drawer they keep focused meant a rebuilt board never reached them). After such a reload the page says once "updated to the latest build".

## Taken, and what I did with it

**The live layer never deletes what they wrote.** Only their own reset button or the delete on a pin or tray item removes anything. When a send is received, each pin, each card note and each moved card that was in the send is marked taken, stays on the board, and is not sent again until they edit it. If the board is rebuilt before the receipt shows, the rebuilt page marks the same items taken from the record the send left in their browser. What the next send holds back is never silent: "copy my answers" and Send end with `Already received, not repeated: N`, held-back items alone are nothing to send, and shift-clicking "copy my answers" copies everything. The mark never claims more than is true: with nothing stated it reads `taken, not yet answered`, and a tick alone never appears.

A second exception, the user's call of 2026-10-15: the tray of **Comments whose place changed** has a **take into account** button. It sends every item in the tray to the listening session as its own send (`## Comments whose place changed: take into account, then clean up`), and once that send is received the items sent unchanged leave the tray; one edited since stays. The session folds what is still relevant into the board, as for any send; the send stays in `<board>.answers-log.md`. Without the live server the button copies the items for a paste instead. The live layer exposes `window.liveHandOver(text, done)` for it.

One exception, the user's call of 2026-10-14: the **Anything else** box (and a board's own closing comment) is a message, not a note on something, so once a send carrying it is received it is emptied, unless they typed more since. The send itself stays in `<board>.answers-log.md`. A board takes part through `window.brainstormTake(items)`, which Live calls on receipt with what `window.brainstormItems()` returned at send time; the PR template and the board runtime both define it.

State the effect per item with `taken`. The send lists pins as `[p...]` right after their number, and cards by their number, so the id is in front of me:

```bash
bun ../Tools/Live.ts taken <dir>/<board>.html p1abc "moved it under the risks zone"
bun ../Tools/Live.ts taken <dir>/<board>.html d2 "added the option and picked it as lean"
```

A card id `d<N>` is the number in the send; it is stored by the card's question, so a rebuild that renumbers cards keeps the mark on the right card. The effect lands in `<board>.taken.json` (inside the served folder, like every other file here), the page polls it through `/live/taken` behind the same `Host` and `Origin` guard, and the mark reads `taken: <what I did>`. No text clears the wording back to `taken, not yet answered`. Everything shown is set as text, so a pin or an effect that looks like markup stays text. The `say` that follows a fold is where the whole effect is told.

## The Claude drawer

The drawer is optional per board. `drawer: off` in the board source's frontmatter (or `--no-drawer` on the build) leaves the page with Send, its receipt and the listener dot on Send, but no Claude tab, no drawer and no chat; replies then arrive as toasts that stay thirty seconds or until clicked. The default is on.

My replies are no longer corner toasts. The Claude tab opens a drawer on the right that holds the whole conversation, their messages and mine, oldest first, with an unread count on the tab; a reply that arrives while it is closed also shows as a toast, dismissed by a click anywhere on it. The drawer has its own chat field for general comments, the ones about no card or pin: Enter (or Ctrl+Enter) sends it as a `CHAT` event, Shift+Enter is a new line: a chat is the one input where Enter sends; Ctrl+K opens the drawer with the cursor in it from anywhere on the board; Ctrl+Shift+Enter stays the board's Send, kept in `<board>.replies.jsonl` with `who: "you"`, and never written to the answers files. Answer it with `say`, like a send.

**Skills by `/`.** Typing `/` at the start of any word in the chat lists the installed skills, filtered as they type, with the one-line description beside each name. Arrow keys move, Enter or Tab inserts `/<Name> `, Escape closes the list (and only the list). The list comes from `GET /live/skills`, behind the same `Host` and `Origin` guard: the server reads the frontmatter of `../../*/SKILL.md` (the folder can be changed with `NICEBOARD_SKILLS_DIR`, which the tests use), resolves each folder's real path, skips a skill with `user-invocable: false`, and sends only `name` and the first sentence of `description` (cut before `USE WHEN`, 160 characters at most); no other field and no file body leaves the folder. The list is cached for 30 seconds or until the folder changes.

A chat message holding `/<Name>` of an installed skill as a word, at its start or anywhere later (typing `/` at the start of any word lists the skills), is a `CHAT` event marked on its first line, `CHAT <time> <board> <n> lines skill=<Name>`, and its `MORE` lines hold the whole message. **Run it:** invoke that skill through the Skill tool with the rest of the message as its arguments, then answer in the drawer with `say`, as for any `CHAT`. A message that merely mentions a skill, or names one that is not installed, carries no mark and is an ordinary comment.

**How my replies read in the drawer**. The drawer is the board's conversation, not the terminal, so a reply there is written for the board: open with a short summary in the board's own terms (what they asked, what the board does now), then say plainly what changed, with as much detail as they need to find and try it (which button, which view, which key, which file). No banner, no `VERIFY` block, no closing voice line: those belong to the terminal. Bold, inline code, markdown links and bare URLs render, and links open in a new tab, so link the PR, the commit and any page named.

**Working.** `status` puts a line in the drawer, `Claude is <doing>…`, and pulses the tab's dot until my next `say`, or for 3 minutes. Without a status, the page infers it: a message or a received send newer than my last reply, under 3 minutes old, reads as me working on it, but only while a session listens: with nobody listening nothing is reading, and the dot says so. An explicit `status` is always shown.

## Folding a send

1. Apply it to the source exactly as a pasted answer would be: the owning skill's rules hold, including that a note on a card binds.
2. Rebuild the board **to the same path** with the Build workflow. The page polls its own version, fetches the new build and patches it into the open page, zone by zone, so what they are typing, their focus, their scroll position, open popups, the drawer and their stored state are never touched. Only zones whose content changed are morphed; pins, taken marks, the tray and the layout are redrawn afterwards; every sticky from the source takes the new text (they do not edit those, they comment on them). A change that cannot be patched safely falls back to a reload, which waits until they are idle (nothing focused that takes text, nothing typed for five seconds, no chat draft): the runtime or the styles changed, a card was reworded or gained or lost an option, or a card, sticky block, figure or sketch was added or removed. The patch is a small DOM morph inlined in the live layer, offline, with no library.
3. `say` one line on that board: what was decided, what changed on the board, what is waiting on them next. It lands in the Claude drawer. For a long fold, set a `status` first so they see the work in progress.

When the rebuilt page loads it keeps everything they wrote. Picks are not marked taken, so the next send carries them again: fold idempotently. Stored picks, notes and comment pins on a card follow its question when cards are added, removed or renumbered. Nothing is dropped when a board changes under them: a pin on a zone is anchored by the zone's stable key (the slug of its heading, `data-zk`), so zones added, removed or reordered do not move it, and a renamed zone is found again by the words the pin was left on. A pin or card whose place is gone, a card whose question was reworded or removed, and a pick whose option text changed, are listed in a "Comments whose place changed" tray at the top of the board with their stored words, zone or question, and the option they picked. An edit of a source sticky stored by an older page is ignored: it is neither shown, listed nor exported. Each is editable and deletable there, and each still goes out with the answers (as `### Cards whose question or answer changed` for cards).

## A second copy of what they write

A browser can lose its storage (a cleared profile, a crash, a private window), and a note typed there is gone. So a served board keeps a second copy on the server. Every save of the board state is pushed to `POST /live/state?f=<board>.html`, about one second after the last change (and at once when the tab is hidden), never under `?ephemeral`. The server keeps `<board>.state.json` (the latest, replaced whole) and appends `{at, state}` to `<board>.state-history.jsonl` for every change, skipping a state equal to the latest; both sit in the served folder, behind the same `Host` and `Origin` guard and board validation as everything under `/live/`. A push over 1 MB is refused, and a history over 8 MB is trimmed by age: every snapshot of the last 7 days and the last 20 whatever their age stay (past twice the cap, in bytes, the oldest of those go first).

A push over 64 KiB (counted in bytes, not characters) is sent without `keepalive` (the fetch spec refuses a larger keepalive body), and a push the server refuses or that fails shows a toast, "server copy not kept", so a board that has stopped autosaving is never silent. The Reset button empties the server copy too, so the restore bar does not offer the cleared answers back. Under `?ephemeral` Reset touches nothing stored, neither the browser's copy nor the server's. The request body of the whole server is capped at 2 MB, and a `.plain.html` page is not a board for any of this.

On load, if the browser holds no state, or an older one by its `savedAt` stamp, and the server has a snapshot, a bar at the top offers `Restore`. It is never silent: nothing is written until they click, a browser copy that is newer or equal is never offered over, and the click re-checks before it writes. `Not now` hides the offer for that snapshot for the session.

To recover their words without the browser:

```bash
bun ../Tools/Live.ts state <dir>/<board>.html [--at <iso>]
```

It prints their notes, picks, added stickies, pins (with their ids, marked when taken), moved cards and closing comment in the export format, from the latest copy or, with `--at`, from the newest snapshot at or before that time. The board's own `.html` must be beside the state, since it names the questions.

## Gotchas

- **`http://127.0.0.1` and `file://` are different origins, so they hold different answers.** Picks and notes live in the browser's storage for the origin the page was opened from: what they did on the `file://` copy is invisible on the live page and the other way round. Hand over one URL. When they have already answered on a `file://` copy, ask them to press "copy my answers" there and paste, rather than redo it.
- **`?ephemeral` checks touch nothing.** A probe opened with `?ephemeral` neither reads nor writes their stored state, and Send still posts, so a probe that presses Send produces a real `SEND`. Ignore it, or probe on a copy of the folder. The bar says so in bold from the first load ("nothing you write here is kept, a reload loses it"), and since 2026-10-15 the view is marked at a glance too: a red frame around the page, an `EPHEMERAL · nothing kept` badge that stays in view, and `[ephemeral]` before the tab title, so a probe tab is never mistaken for their own. Never hand them an `?ephemeral` link to answer on, and close probe tabs when done.
- **Every POST the page makes declares its content type** (`text/markdown` for Send and chat, `application/json` for the server copy). A bare string body goes out as `text/plain`, which SvelteKit's CSRF check refuses from another origin as a form submission, so on the dashboard's boards host Send, chat and the server copy all answered 403 until 2026-10-13. `vite dev` skips that check: only the built server reproduces it. `Live.test.ts` holds the line.
- **A copied or renamed `.html` keeps the key it was built with**, here as on `file://`. Build to the path that is served.
- **The server and the tail write only inside the folder they serve**: `<board>.answers.md`, `<board>.answers-log.md`, `<board>.replies.jsonl`, `<board>.status.json`, `<board>.taken.json`, `<board>.state.json` and `<board>.state-history.jsonl` (the server copy of their writing) and `.live/` (the heartbeats in `.live/listeners/`, each tail's mark in `.live/marks/`, the receipts in `.live/received/`). Those files are the conversation; they stay in the repo's `.local/` with the board.
