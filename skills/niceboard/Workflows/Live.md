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
bun $L taken <dir>/<board>.html <p...|d<N>|f<N>> "<what I did>"   # what I did with a pin, a card note or a PR board finding they sent; the board marks it
bun $L say <dir>/<board>.html "<text>"   # my reply, in that board's Claude drawer; clears my status
bun $L status <dir>/<board>.html "<doing>"   # what I am working on, shown until my next say; no text clears it
bun $L correct <dir>/<board>.html --file=<corrected.txt> [--box=<n>] [--touches="<what changed>"]   # the corrected text of their reply, into the reply box they write in (box 1 by default) and into its sent zone with the touches; their text stays one undo away
bun $L ask <dir>/<board>.html --header "<chip>" --question "<q>" --option "<label> :: <description>" --option ... [--multi] [--wait]   # a question as a card in their drawer; --wait blocks until the question is answered, then prints ANSWER
```

`say`, `status` and `taken` take the board's page itself, `<dir>/<board>.html`; a folder or a `--board` flag is refused, because it once wrote the reply to a file no page reads and the user never saw it. **On a PR board, every chat reply links the code it names**: `[external-link.ts:28](#f=ui/src/lib/utils/external-link.ts:28)` opens a changed file at that line, `#r=<path>:<line>` any file of the repo; the drawer renders both as links that stay on the page.


**What they sent shows under each reply's stub.** After a Send succeeds, the page posts each reply box's addressee and text to `/live/sent`, the server keeps the latest per box in `<board>.sent.json` (a Send older than the one kept never replaces it), and the page shows it under that box's stub, headed "sent HH:MM", polled every three seconds. A text whose first line is `Title: …` shows the title and the body as two blocks, each with its own copy button. `correct` replaces that text and heads it "corrected HH:MM: <touches>".

**A correction of their reply goes into their box.** On a facts board, `correct` writes the corrected text into the `board-reply` box they wrote in: the board's stored state takes it (`reply`, with their text kept as `replyOriginal`), so the page loads it, and an open page takes it within three seconds through `/live/correct`, saved like their own typing, with a button that puts their text back as one undo. A correction older than what they typed since is never applied over it, and an empty box or a box the board does not have is refused. A correction the board took once, applied or undone, is kept by its time in the board's state (`corrected`), so a new tab never brings an undone one back; one the page does not apply is said in the browser console. Never a rewrite: what goes in is the typo pass of `client work/Workflows/FactsBrief.md` § The handback, nothing more. A correction the page refuses (they undid it, the board already took it, or they typed after it was made) reaches the session: the page posts the refusal to `/live/correct`, and the tail prints `CORRECT_REFUSED <time> <board> box <n> (correction of <at>): not applied, …`, so the session knows their box kept their own text.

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
| `SEND <time> <board> <n> lines [skill=<Name>]` | the user pressed Send on that board; with `skill=<Name>` one of the comments in it asks for that skill |
| `CHAT <time> <board> <n> lines [skill=<Name>]` | the user wrote in the Claude drawer: a general comment, answered with `say`; with `skill=<Name>` they asked for that skill (see Skills by `/`) |
| `ANSWER <time> <board> <id> <n> lines` | the user answered a question put with `ask`: `MORE picked: …` then `MORE other: …` for their own words |
| `MORE <line>` | one line of what they sent, the same markdown "copy my answers" produces, or their drawer message |
| `FILE <absolute path>` | a file their drawer message carries (an image, a PDF, anything they pasted or dropped, or a diagram part they asked about): read it before answering |
| `ZONE <absolute path> <x,y,w,h> [px <X,Y,W,H>] [label="<label>"]` | a zone they drew on an image in the viewer: the rectangle in fractions of the image, and in pixels of the full image when its format says its size; crop that region and read it, their comment is on the `MORE` line of the marker, and `label` is the label they gave it |

A send's `SEND` and `MORE` lines are written in one go, so they arrive as one notification holding the whole message. The latest send is also on disk as `<board>.answers.md`, and every send ever made is appended to `<board>.answers-log.md`; read the file when a notification looks cut.

**A restarted tail loses nothing and repeats nothing.** With the same identity it resumes from its own mark and prints only events after it, so a Monitor that expired while they were writing is re-armed and the send that landed in between arrives on the first poll. A tail with an identity new to the folder starts with what nobody has taken yet (a send no tail has drained, as the receipts say; an event without a `sent` time is dated by its `at`), not with the whole history, and when the folder still has the old shared `tail.mark` it starts from that. A tail started with no `--as`, no `--id` and no session id warns on stderr that its identity is shared; a `--board` naming a file not in the folder warns too. The old shared `tail.mark` is used only by callers that pass no identity.

## Who is listening

The bar gets no new text: it is already full on a board with many sections. Send carries a small dot, green when a session listens and a grey ring when none does, and the Claude tab in the bottom-right corner carries the same dot; the top of its drawer says who listens and since when, and opens on the detail (one line per listener: its label, short session id, the folder it was started from, when it started, its last beat). While a session listens, "copy my answers" is hidden, since Send carries the answers; when none does, it comes back as the fallback.

Each running tail writes `.live/listeners/<pid>.json` every 2 seconds and removes it on a clean stop (SIGTERM, SIGINT, SIGHUP). A tail that crashed, was killed hard or whose Monitor expired stops beating, and a beat older than 8 seconds (`STALE_MS`) counts as gone, so the page turns grey within about 11 seconds at worst and at once after a clean stop. A new tail removes beats that old before writing its own. The file holds the label, the short session id, the basename of the tail's working directory, the boards it is bound to (empty for a folder-wide tail) and two times; the endpoint returns those fields and nothing else, and `?f=<board>.html` narrows it to the tails bound to that board plus the folder-wide ones (the page always asks with its own board), behind the same `Host` and `Origin` guards as the rest of `/live/`.

**Name the tail.** `--as "<label>"` sets the line they read, for instance the task the session is on. Without it the label is the basename of the directory the tail was started from and the first 8 characters of `CLAUDE_CODE_SESSION_ID`, as in `myrepo · a9409a98`, which matches the session id Claude Code shows.

## Send and its receipt

The button reads `Send to Claude` with its shortcut, `Ctrl+Shift+Enter`, written on it. One press is one send: a held key's repeats are ignored, and the server drops a send whose text equals the board's last one within 5 seconds (it answers with the first send's time and `duplicate: true`). The button then reads `sent`, and `received by Claude` once a tail has drained the event: `drain` records the newest event it took per board, a `SEND` or a `CHAT`, in `.live/received/<board>.at` (one small file per board, so tails draining together never overwrite each other), which the page polls through `/live/received`. On receipt the page shows one toast and marks what the send carried as taken (next section); it removes nothing. A send or chat that fails is never quiet: a failed send turns the button to `not sent`, a failed chat keeps its text in the box, and a toast that stays thirty seconds says whether the server refused it (with its status), answered something unreadable, or is not answering, and says where their words still are, and a failed send shows "copy my answers" even while a session listens, until the next send succeeds. Every live board hot reloads: a rebuild is patched into the page in place when it can be, and otherwise the page reloads itself. Nothing they are typing is ever lost to it (2026-10-22, after a comment box lost its text to a reload): every box keeps its text as they type, the comment box and the drawer's chat included, and after a reload the comment box opens again on its part with its text, and the drawer opens on its chat draft. A style-only change is swapped into the page in place, with no reload. A change that needs the reload waits while they are busy: they typed in the last five seconds, a text field has focus, a comment box or the « Anything else » box is open, the chat holds a draft, or a drawing is in progress. Meanwhile a quiet bar says « mise à jour prête » ("update ready" on an English board) with an apply button, so a rebuilt board still reaches them, at their click. When they are idle, it reloads by itself, and the page says once "updated to the latest build".

## Taken, and what I did with it

**The live layer never deletes what they wrote.** Only their own reset button or the delete on a pin or tray item removes anything. When a send is received, each pin, each card note and each moved card that was in the send is marked taken, stays on the board, and is not sent again until they edit it. If the board is rebuilt before the receipt shows, the rebuilt page marks the same items taken from the record the send left in their browser. What the next send holds back is never silent: "copy my answers" and Send end with `Already received, not repeated: N`, held-back items alone are nothing to send, and shift-clicking "copy my answers" copies everything. **One comment can go on its own**. Each card note has `send this note`, shown while the note holds words not yet sent; a pinned comment has no send of its own and leaves with the board's Send. The send is an ordinary `SEND` carrying only that note, in the export's own shape (the card with its pick and note), so a `/<Name>` in it is marked like any send. Once it is sent the item is taken, so the board's Send and "copy my answers" count it among `Already received` instead of repeating it. Ctrl+Enter in a box only saves. The mark never claims more than is true: with nothing stated it reads `taken, not yet answered`, and a tick alone never appears.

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

**One conversation per board and per round, never carried over** (#435): a new round starts an empty chat, and no board ever shows another board's or another round's history.
The round is read from the head of the board's source, `<board>.md` beside the page: `round:` when set, else a PR board's `head:`, quotes around the value dropped.
The head is the block between a first line `---` and the next line that is `---`, so a `head:` in the body never counts.
When it differs from the round recorded in `<board>.replies.round` (empty for a source that names none), the next read or write of the chat moves the old history to `<board>.replies.<until>.jsonl`, named by its last message's time, and the drawer opens empty.
An archive is kept beside the board, never deleted and never overwritten (a second archive with the same time gets a `-2` suffix); it is hidden from the drawer, not unreachable, since the file sits in the served folder.
A rebuild that keeps the round keeps the history, and so does a source with neither field.
A board whose chat was never recorded (every board on the day this landed) adopts its current round and keeps its history, so the change never hides a live round's chat.
To open a new round on any board, change or add `round:` in its source, including on a board whose source named no round before.
The server's poll and a `say` can see the same change at once, so the move holds `<board>.replies.lock` and checks the record again under it; a hold older than ten seconds is taken over.
A question asked with `ask` before a round changes is archived with its round, so an answer to it afterwards is refused as unknown: ask it again in the new round.
Every reader and writer of the chat (the page, a chat send, `say`, `ask` and its answer) goes through `repliesPath` in `Tools/Live.ts`.

**Skills by `/`.** Typing `/` at the start of any word in the chat, or in any comment input on the board (a pin's box, a sticky's comment, a card note, the closing comments box; the user, 2026-10-22), lists the installed skills, filtered as they type, with the one-line description beside each name. Arrow keys move, Enter or Tab inserts `/<Name> `, Escape closes the list (and only the list): while the list is open its keys come first, and with it closed a comment box's Enter is a new line again. One picker serves every box, floating under a comment box and above the chat in the drawer. The list comes from `GET /live/skills`, behind the same `Host` and `Origin` guard: the server reads the frontmatter of `../../*/SKILL.md` (the folder can be changed with `NICEBOARD_SKILLS_DIR`, which the tests use), resolves each folder's real path, skips a skill with `user-invocable: false`, and sends only `name` and the first sentence of `description` (cut before `USE WHEN`, 160 characters at most); no other field and no file body leaves the folder. The list is cached for 30 seconds or until the folder changes.

A chat message holding `/<Name>` of an installed skill as a word, at its start or anywhere later (typing `/` at the start of any word lists the skills), is a `CHAT` event marked on its first line, `CHAT <time> <board> <n> lines skill=<Name>`, and its `MORE` lines hold the whole message. **Run it:** invoke that skill through the Skill tool with the rest of the message as its arguments, then answer in the drawer with `say`, as for any `CHAT`. A message that merely mentions a skill, or names one that is not installed, carries no mark and is an ordinary comment. A Send is marked the same way, `SEND ... skill=<Name>`, when a comment in it names an installed skill: the picked skill travels inside the comment's text, so the export carries it as written.

**Files in the drawer**.
The reader pastes or drops any file into the drawer, up to 15 MB; it is written beside the board in `attachments/`, named by the screenshot rule (`<board>-<what>-<YYYY-MM-DD>-<HHMM>.<ext>`), and that folder carries a `.gitignore` of `*`, so nothing in it is ever committed.
The file shows as a chip until their message goes, then the message carries it as a marker line, `[image: <name>](attachments/<file>)` or `[file: <name> · <size>](attachments/<file>)`, and the tail names it on a `FILE` line by its absolute path: read every `FILE` before answering.
**Ask Claude about this** on a part of a diagram also attaches the drawing cut around that part, the node with its edges, as an SVG image.
In the drawer an image shows as a thumbnail that opens in the zoom viewer (zoom, pan, Esc), above the drawer (z-index 415 over its 410, while a board's own diagrams keep the viewer under it), so the drawer never hides the image, and Esc closes that viewer before the drawer; an SVG only ever inside an `img`; any other file is a chip that opens in a new tab; files are served with `nosniff` and a sandbox CSP, an HTML file included, which is never served as a board: `attachments/` is never a board folder, so its pages are not listed and no live endpoint takes one.
**Zones on an image** »).
An image from the drawer opened full screen has **annotate a zone** (key `a`): the reader drags a rectangle, writes what is wrong there (Ctrl+Enter keeps it, Esc cancels without closing the viewer), and the zone waits as a chip, editable or deletable from its own box, until the message goes.
Several zones go in a row: after **keep the zone** the viewer is ready for the next one, until Esc; each can carry a short label (bug, idée, question, à revoir, or any words), shown beside its number.
**send N zones** in the viewer bar, or Ctrl+Shift+Enter in a zone's box, keeps that zone and sends the batch with whatever the chat box holds, and the viewer stays open.
The message carries it as `[zone: x,y,w,h · <label>](attachments/<file>) <comment>`, the ZONE line ending with `label="<label>"`, or `[zone: x,y,w,h](attachments/<file>) <comment>` without one, in fractions of the image so it names the same pixels at any zoom; the drawer shows it on its image, and the viewer draws every zone of that image, numbered.
**To show them an image**, put it in the board's folder and add it to a reply: `bun Live.ts say <board> "<text>" --image <path>`; a path outside the board's folder is refused, so copy a capture there first.

**How my replies read in the drawer**. The drawer is the board's conversation, not the terminal, so a reply there is written for the board: open with a short summary in the board's own terms (what they asked, what the board does now), then say plainly what changed, with as much detail as they need to find and try it (which button, which view, which key, which file). No banner, no `VERIFY` block, no closing voice line: those belong to the terminal. Bold, inline code, markdown links and bare URLs render, and links open in a new tab. **Every PR, issue or commit a session names in the drawer is a markdown link to its forge URL**, `[#181](https://github.com/owner/repo/pull/181)` and never a bare `#181`, and so is any page named.

**Working.** `status` puts a line in the drawer, `Claude is <doing>…`, and pulses the tab's dot until my next `say`, or for 3 minutes. Without a status, the page infers it: a message or a received send newer than my last reply, under 3 minutes old, reads as me working on it, but only while a session listens: with nobody listening nothing is reading, and the dot says so. An explicit `status` is always shown.

**A question in the terminal is announced in the drawer first**. Before a session asks them something in the terminal (a choice, an approval, anything it waits on), it says so with `say` on the board they are using, in one line naming the question, so they know the process is blocked and where to answer instead of waiting on a board that has gone quiet.

**Better still, ask the question in the drawer**. `ask` puts it on the board they are using as a card: a header chip, the question, 2 to 4 options each with a line saying what it changes, one pick or several with `--multi`, and a box for an answer in their own words, where Enter is a new line and Ctrl+Enter sends. The card opens the drawer, holds a reload back while they are choosing, and keeps their choice through a redraw. Their answer is checked against the options, kept in the conversation, and arrives on the tail as one event, `ANSWER <time> <board> <id> <n> lines` followed by `MORE picked: a | b` and `MORE other: <their words>`. `ask --wait` blocks until it does, the way AskUserQuestion blocks in the terminal, and prints the same lines, so the session reads the answer exactly where it would have read the terminal's. A question is answered once. A second answer is refused.

## Folding a send

1. Apply it to the source exactly as a pasted answer would be: the owning skill's rules hold, including that a note on a card binds.
2. Rebuild the board **to the same path** with the Build workflow. The page polls its own version, fetches the new build and patches it into the open page, zone by zone, so what they are typing, their focus, their scroll position, open popups, the drawer and their stored state are never touched. Only zones whose content changed are morphed; pins, taken marks, the tray and the layout are redrawn afterwards; every sticky from the source takes the new text (they do not edit those, they comment on them). A change that cannot be patched safely falls back to a reload, which waits until they are idle (nothing focused that takes text, nothing typed for five seconds, no chat draft): the runtime or the styles changed, a card was reworded or gained or lost an option, or a card, sticky block, figure or sketch was added or removed. The patch is a small DOM morph inlined in the live layer, offline, with no library. After either path the page badges what the rebuild added or changed and what is still waiting from earlier builds (Format.md § What changed since the last build). The marks ride on the elements as `data-new="<content hash>"`, never in a script, because a script that differs between builds forces the reload.
3. `say` one line on that board: what was decided, what changed on the board, what is waiting on them next. It lands in the Claude drawer. For a long fold, set a `status` first so they see the work in progress.

When the rebuilt page loads it keeps everything they wrote. Picks are not marked taken, so the next send carries them again: fold idempotently. Stored picks, notes and comment pins on a card follow its question when cards are added, removed or renumbered. Nothing is dropped when a board changes under them: a pin on a zone is anchored by the zone's stable key (the slug of its heading, `data-zk`), so zones added, removed or reordered do not move it, and a renamed zone is found again by the words the pin was left on. A pin or card whose place is gone, a card whose question was reworded or removed, and a pick whose option text changed, are listed in a "Comments whose place changed" tray at the top of the board with their stored words, zone or question, and the option they picked. An edit of a source sticky stored by an older page is ignored: it is neither shown, listed nor exported. Each is editable and deletable there, and each still goes out with the answers (as `### Cards whose question or answer changed` for cards).

## A second copy of what they write

A browser can lose its storage (a cleared profile, a crash, a private window), and a note typed there is gone. So a served board keeps a second copy on the server. Every save of the board state is pushed to `POST /live/state?f=<board>.html`, about one second after the last change (and at once when the tab is hidden), never under `?ephemeral`. The server keeps `<board>.state.json` (the latest, replaced whole) and appends `{at, state}` to `<board>.state-history.jsonl` for every change, skipping a state equal to the latest; both sit in the served folder, behind the same `Host` and `Origin` guard and board validation as everything under `/live/`. A push over 1 MB is refused, and a history over 8 MB is trimmed by age: every snapshot of the last 7 days and the last 20 whatever their age stay (past twice the cap, in bytes, the oldest of those go first).

A push over 64 KiB (counted in bytes, not characters) is sent without `keepalive` (the fetch spec refuses a larger keepalive body), and a push the server refuses or that fails shows a toast, "server copy not kept", so a board that has stopped autosaving is never silent. The Reset button empties the server copy too, so the restore bar does not offer the cleared answers back. Under `?ephemeral` Reset touches nothing stored, neither the browser's copy nor the server's. The request body of the whole server is capped at 2 MB, and a `.plain.html` page is not a board for any of this.

**The server file is the record, the browser a cache**. The server embeds its latest snapshot in the page it serves, and the page applies it before the runtime reads storage whenever the browser holds nothing or an older copy by `savedAt`, with no click. A newer or equal browser copy is left alone. The bar at the top is kept for the one case the load cannot settle: the browser holds answers newer than the server's copy and different from it, which means a save never reached the server. It offers `Keep mine`, which pushes the browser copy at once, and `Use the server copy`. Under `?ephemeral` nothing is applied and no bar shows.

**The state follows the board across a rename.** A board compiled as `x.html` and rebuilt as `x.board.html` is one board: a read takes the newer of `x.state.json` and `x.board.state.json`, so a rebuild that changes output names (as on 2026-10-22 at 19:51, when the plain page took `x.html`) loses nothing. The browser's own key is derived from the output name and does not survive such a rename, which is why the server copy has to.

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
- **The server and the tail write only inside the folder they serve**: `<board>.answers.md`, `<board>.answers-log.md`, `<board>.replies.jsonl`, `<board>.replies.round`, `<board>.replies.lock` while a round moves, the archived rounds `<board>.replies.<until>.jsonl`, `<board>.status.json`, `<board>.taken.json`, `<board>.state.json` and `<board>.state-history.jsonl` (the server copy of their writing) and `.live/` (the heartbeats in `.live/listeners/`, each tail's mark in `.live/marks/`, the receipts in `.live/received/`). Those files are the conversation; they stay in the repo's `.local/` with the board.
