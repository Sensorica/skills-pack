# Live

A board is live when the user can answer on it, press Send (or Ctrl+Shift+Enter), and the session that handed it over hears their answers without a paste, rebuilds the board with them folded in, and answers them on the page. The compiled `.html` stays the offline artefact: everything live is injected as the page is served, so a live board and its `file://` copy are the same file.

Every niceboard is live by default: a board handed over is served and watched, whatever skill made it, and the `file://` copy is the fallback for when the server cannot run.

Contract: `bun ../Tools/Live.ts` with no command prints it.

## What done looks like

- **Served on loopback.** `serve` runs in the background for the folder that holds the board, bound to `127.0.0.1` only, and the session knows its port. Loopback alone does not keep other sites out of a browser, so the server answers only a loopback `Host` and refuses any request carrying another site's `Origin`: a page they happen to visit cannot forge a `SEND`, and a rebinding DNS name cannot read the boards.
- **Handed over as the live URL, never `file://`.** One link, from `url`, so every answer lands in the page that can send it.
- **Watched, and seen to be watched.** A Monitor runs `tail` on the same folder and wakes the session on every `SEND` and `CHAT`. The page shows who is listening right now and since when, or that nobody is, and what the session is doing.
- **Every send folded and answered.** Each `SEND` is applied to the board source as the owning skill's "when answers come back" says, the board is rebuilt in place, and `say` puts one line on the page saying what was taken from it.
- **A comment of the user's is analysed before it lands, never pasted.** A pinned comment, a card note or a drawer message that states a fact or an idea is checked against the code, memory and the sources it touches before anything is written: what holds, what does not, what it changes for the board, and the evidence for each. The board may quote them, but the quote comes with that analysis, and a claim that does not hold is said so on the board and in the `say`, never written down as true.
- **The board is kept, never appended to.** Each fold leaves the whole board as one current state (§ Keeping the board).
- **Stopped when the conversation ends.** The server and the Monitor do not outlive the session that started them.

## Commands

```bash
L=../Tools/Live.ts
bun $L serve <dir> [--port=4390]   # serve every board in dir; default dir .local/brainstorms, else .
bun $L url <dir> [<board>.html]    # the live address of the folder, or of one board
bun $L tail <dir> --board <board>.html [--as "<label>"] [--id <id>]   # one line per event of that board, for a Monitor; resumes where it stopped
bun $L taken <dir>/<board>.html <p...|d<N>|f<N>> "<what I did>"   # what I did with a pin, a card note or a PR board finding they sent; the board marks it
bun $L say <dir>/<board>.html "<text>" [--as "<label>"] [--to "<label>"]   # my reply, in that board's drawer, signed with my tail label (--as) and naming who it answers (--to); clears my status
bun $L status <dir>/<board>.html "<doing>"   # what I am working on, shown until my next say; no text clears it
bun $L correct <dir>/<board>.html --file=<corrected.txt> [--box=<n>] [--touches="<what changed>"]   # the corrected text of the reader's reply, into the reply box the reader writes in (box 1 by default) and into its sent zone with the touches; their text stays one undo away
bun $L ask <dir>/<board>.html --header "<chip>" --question "<q>" --option "<label> :: <description>" --option ... [--multi] [--wait] [--as "<label>"]   # a question as a card in their drawer; --wait blocks until the question is answered, then prints ANSWER; with --as their answer goes to that agent alone
```

`say`, `status` and `taken` take the board's page itself, `<dir>/<board>.html`; a folder or a `--board` flag is refused, because it once wrote the reply to a file no page reads and the user never saw it. **On a PR board, every chat reply links the code it names**: `[external-link.ts:28](#f=ui/src/lib/utils/external-link.ts:28)` opens a changed file at that line, `#r=<path>:<line>` any file of the repo; the drawer renders both as links that stay on the page.


**What the reader sent shows under each reply's stub.** After a Send succeeds, the page posts each reply box's addressee and text to `/live/sent`, the server keeps the latest per box in `<board>.sent.json` (a Send older than the one kept never replaces it), and the page shows it under that box's stub, headed "sent HH:MM", polled every three seconds. A text whose first line is `Title: …` shows the title and the body as two blocks, each with its own copy button. `correct` replaces that text and heads it "corrected HH:MM: <touches>". Once the server keeps it, the page marks each box whose text is still what left as sent at that time (`brainstormReplyTaken`, `replySent` in the board's state), and the box keeps its text, so a reload brings it back. The next Send does not carry a reply the reader has not changed since: its export names it `- Already received: my reply to <to>, unchanged since HH:MM` and the page does not post it again to `/live/sent`, so the sent copy keeps its correction; shift-click copy my answers has it whole. A box the reader typed in since is new text and leaves again. When the server does not keep the sent copy, the bar says "sent, but the copy was not kept: the next Send carries the reply again".

**Chat messages are markdown, and a quote is one blockquote**. The drawer draws each message, their and the session's, with the renderer of a reply's Preview (`shared/mdcore.ts` through `shared/mdclient.ts`, `NB.mdChat`) and its raw-HTML allowlist, so blockquotes, lists, paragraphs and line breaks show; a file or zone marker (`[image: ...]`, `[zone: ...]`) is set aside wherever it stands, even after a list or quote mark or in a sentence, and `attach-client.js` draws it from the message's text nodes only, never by rewriting the message's html, so a marker typed into a markdown image title cannot reach an attribute. In the chat a picture from an https address is a link and never loads when the message is drawn, a link written `//host/x` or `\\host\x` is no link (also in a reply's Preview), and fenced code is left as written. Each message has the id `liveMsg-<digits of its time>`. Quoting a message (Ask Claude on it, or on a selection of it) writes a real `>` blockquote of its words ending in `[↩ Claude 21:29](#liveMsg-...)`: no reference chip and no link line, so the words appear once, and the link, which names who and when for the session, goes to that message through the page's own in-page link handler. A message stored with `&gt;` at a line start, or with the doubled form an older drawer wrote (a `[...](board#liveMsgs)` link line above the same quote), is drawn as the one quote it was meant to be (`shared/mdchat.ts`). No code path was found that stores the quote escaped: the quote action assigns the text to the box as written.

**The board comes before the box**.
Any version the session produces of what they wrote (a corrected reply, a filled placeholder, a restructured draft) lands first in the board's source, rebuilt and seen on the page, then, if at all, in their box through `correct`.
The box is a convenience that refuses whenever they typed after the correction; the board is the surface they read.
Bad: on 2026-12-05 their list for Jarod was corrected into the box only, the box refused it, and the board still showed an older draft: « Tu n'as surtout pas updaté le fucking board ! ».
Correct: fold the version into a zone of the source, rebuild, take a pixel shot of it, then run `correct`, and say on the drawer where it is on the board.

**A correction of the reader's reply goes into their box.** On a facts board, `correct` writes the corrected text into the `board-reply` box the reader wrote in: the board's stored state takes it (`reply`, with their text kept as `replyOriginal`), so the page loads it, and an open page takes it within three seconds through `/live/correct`, saved like their own typing, with a button that puts their text back as one undo. A correction older than what the reader typed since is never applied over it, the box opens on the latest corrected version (a box a Send emptied on an older board is refilled from the sent copy in `<board>.sent.json`, and so is one still holding the text as sent while the sent copy carries a correction, their text one undo away), a text the last Send carried unchanged stays delivered once corrected (undoing the correction makes their own text new again, so the next Send carries it, and a correction taken or undone is never taken again, the first look at the sent copy included), and a box never written in or a box the board does not have is refused. A correction the board took once, applied or undone, is kept by its time in the board's state (`corrected`), so a new tab never brings an undone one back; one the page does not apply is said in the browser console. Never a rewrite: what goes in is the typo pass of `client work/Workflows/FactsBrief.md` § The handback, nothing more. A correction the page refuses (the reader undid it, the board already took it, or the reader typed after it was made) reaches the session: the page posts the refusal to `/live/correct`, and the tail prints `CORRECT_REFUSED <time> <board> box <n> (correction of <at>): not applied, …`, so the session knows their box kept their own text.

`serve` is long-lived: start it with Bash `run_in_background`, then read the port back with `url` rather than assuming 4390, which another repo's server may already hold. A taken port makes `serve` exit with one line saying so; pass `--port=` to pick another. `url` pings the server before printing its address, so a server that died answers "not running" (and its stale `.live/server.json` is removed) instead of a dead link.
The ping carries the real path of the folder the server serves (`x-live-dir`), and `url` trusts a server only when that path is its folder: on 2026-11-23 a stale record named port 4390, the server of another folder answered there, and the user got a link to a 404.
Every server also records itself in `~/.local/state/niceboard/live-servers/<port>.json` (`NICEBOARD_LIVE_REGISTRY` overrides it), so a board not found on one server gets a page that links it on the live server that holds it, lists the close names and every board of the folder; the index and a refused path are pages in the same look, dark first with a light variant (`Tools/shared/livePages.ts`).

## The watch

Arm a Monitor on the tail, with the longest timeout, and re-arm it on expiry.
The Monitor tool, `timeout_ms: 1800000`, never a Bash call: the background guard hook refuses `Live.ts tail` on the Bash lane, in the background (its output goes to a file that never wakes the session; 2026-12-02, three Sends seen only at Stop) and in the foreground (it never returns), and no escape lets it through.
Bind it to the board you handed over, which is the default way to watch one:

```bash
bun ../Tools/Live.ts tail <dir> --board <board>.html
```

`--board` is repeatable or a comma list (`--board a.html,b.html`), and the `.html` may be left off. A bound tail prints only the events of its boards and shows as listening on those boards only, so the dot and the drawer line on board A never show a session that only watches board B. A tail without `--board` watches the whole folder, as before, and counts as listening on every board.

**Every tail has its own mark and sees every event.** Marks live in `<dir>/.live/marks/<id>.mark`, one per tail, where the identity is `--id` when given, else the boards plus the `--as` label (the default label is the folder name and the short session id, which a restarted tail in the same session reproduces). Two sessions on one folder, or two tails on one board, never consume each other's events. Two sessions that share a folder name and no session id must tell themselves apart with `--as` or `--id`, or they share a mark.

Its lines:

| Line | Means |
|---|---|
| `LIVE <time> watching <dir> as <label>` | the tail started; nothing to do |
| `SEND <time> <board> <n> lines [skill=<Name>] [to=<recipient>]` | the user pressed Send on that board; with `skill=<Name>` one of the comments in it asks for that skill; `to=` says who they sent it to (§ Several agents on one board) |
| `CHAT <time> <board> <n> lines [skill=<Name>] [to=<recipient>]` | the user wrote in the drawer: a general comment, answered with `say`; with `skill=<Name>` they asked for that skill (see Skills by `/`) |
| `ANSWER <time> <board> <id> <n> lines [to=<recipient>]` | the user answered a question put with `ask`: `MORE picked: …` then `MORE other: …` for their own words |
| `REACT <time> <board> <emoji> <label> on <msg time> "<excerpt>"` | the user reacted to one of my drawer messages, without writing: do what the reaction asks (table below) |
| `UNREACT <time> <board> <emoji> <label> on <msg time> "<excerpt>"` | they took that reaction back: undo nothing done, but stop acting on it |
| `MORE <line>` | one line of what they sent, the same markdown "copy my answers" produces, or their drawer message |
| `MORE ↪ <rest>` | the line above goes on. A line longer than 300 UTF-16 units is broken before a run of whitespace into continuation lines, the run opening the `↪` piece, and never inside a character or an emoji, so joining each `↪` piece to the line above as it is gives their line back. `<n> lines` on the head line counts their lines, not the printed ones. Accepted limit: a line they typed that starts with `↪ ` reads as a continuation of the line above; the conversation file holds their text as they wrote it |
| `FILE <absolute path>` | a file their drawer message carries (an image, a PDF, anything they pasted or dropped, or a diagram part they asked about): read it before answering |
| `ZONE <absolute path> <x,y,w,h> [px <X,Y,W,H>] [label="<label>"]` | a zone they drew on an image in the viewer: the rectangle in fractions of the image, and in pixels of the full image when its format says its size; crop that region and read it, their comment is on the `MORE` line of the marker, and `label` is the label they gave it |

A send's `SEND` and `MORE` lines are written in one go, so they arrive as one notification holding the whole message. The watcher cuts each line at 500 UTF-16 units and trims trailing whitespace, which is why the tail wraps a long line into `MORE ↪` lines rather than printing it whole. The latest send is also on disk as `<board>.answers.md`, and every send ever made is appended to `<board>.answers-log.md`; read the file when a notification looks cut.

**A restarted tail loses nothing and repeats nothing.** With the same identity it resumes from its own mark and prints only events after it, so a Monitor that expired while they were writing is re-armed and the send that landed in between arrives on the first poll. A tail with an identity new to the folder starts with what nobody has taken yet (a send no tail has drained, as the receipts say; an event without a `sent` time is dated by its `at`), not with the whole history, and when the folder still has the old shared `tail.mark` it starts from that. A tail started with no `--as`, no `--id` and no session id warns on stderr that its identity is shared; a `--board` naming a file not in the folder warns too. The old shared `tail.mark` is used only by callers that pass no identity.

## Several agents on one board

Several agents can follow one board at once, each through its own tail: Claude in Claude Code, Hermes in their harness, any other.
The reader picks, on the board, who a send goes to: one agent, by the label its tail gave with `--as`, or « Tous ».

- **The choice.** The drawer carries an « À » selector above its chat, and the bar carries the same one beside Send whenever two agents or more listen or their pick is one agent; both are one choice.
  Its options are the labels of the tails listening on that board now, plus « Tous ».
  The last pick is kept in localStorage per board (`<board key>:v1:to`, never under `?ephemeral`) and comes back on that board's next load; another board on the same origin keeps its own pick, so choosing Hermes on one board never sends to Hermes from a board they do not listen on, and a board never picked on sends to « Tous ».
  Every send surface uses it: the drawer's chat, Send with everything it carries (decision cards, comments, stickies, the closing box, a note sent on its own, replies), and the hand-over of moved comments.
  Enter still sends the chat, Ctrl+Enter a reply box, Ctrl+Shift+Enter the board.
  The Send button names the recipient (« Envoyer à Hermes (Salt) », « Envoyer à tous »), and keeps `Send to Claude` while a single agent listens and the pick is « Tous ».
  The chat box's placeholder says the same: « General comments for Hermes (Salt) » for one agent, « General comments for every listening agent » for « Tous » while two or more listen, and the usual « General comments for Claude » otherwise; a board that set its own hint (an old board-reply) keeps it.
- **A pinned comment has its own recipient**.
  On a served page the comment box carries the same « À » choice.
  It defaults to the agent that holds the part: the closest `data-owner` (an implementation step's `owner:`, written on its row), matched to a listener's label, case aside, then by first word (« Hermes (sous-agent) » goes to « Hermes (Salt) »), `me` to « Claude »; an agent this browser saw once stays the default after its tail stopped.
  A part nobody holds takes the page's pick.
  The choice stays changeable and is kept on the pin.
  The export writes it inside the pin's brackets, `- 1. [p1 · to Hermes (Salt)] On **S1** ...`, and Send leaves as one send per recipient: each tagged comment in a send to its agent, every other line (cards, replies, stickies, the closing box, untagged comments) in a send to the page's pick.
  So a comment on a Hermes step reaches Hermes alone.
  `<board>.answers.md` holds the last part sent; `<board>.answers-log.md` keeps every part.
  The tray's « take into account » hand-over still goes to the page's pick as one send.
- **An absent recipient is said plainly, and loses nothing.** A pick whose agent is not listening stays in the list as « <label> (n'écoute pas) », the drawer says that what the reader sends is kept and its next tail receives it, and Send reads `sent HH:MM, waiting for <label>`.
- **The event.** The page posts `to=<label>` or `to=all` with every send; the event and their chat record keep `to`, and the tail prints it at the end of the header line, after any `skill=`: `to=all`, a bare label, or a quoted one when it holds spaces (`to="Hermes (Salt)"`).
  Nothing else on the line or in the `MORE` lines moved.
  A tail prints only what is addressed to its `--as` label or its `--id` (case aside) or to all.
  An event without `to` (an older page, Orient, a script) is for every tail, with no `to=` printed; a tail without `--as` hears everything for all.
- **Nothing is lost.** Each tail keeps its own mark, so an event for another agent only moves this tail past it.
  A send for an agent that never tailed this folder waits for it: a tail new to the folder skips what any tail took for all (as before), but what was for it alone it skips only when its own receipt (`.live/received/<board>@<label>.at`) says a tail of its label took it.
  The board's receipt (`.live/received/<board>.at`) moves only for a send or chat to all: a message one agent took for itself moves its own receipt alone, so it never marks an all-send as taken for another agent's new tail.
  The page polls `/live/received?to=<label>`, so `received by Hermes (Salt)` means Hermes's tail took it.
- **Answers and reactions go back to who asked.** `ask --as "<label>"` names the asking agent on the card, and their answer reaches that agent alone (`ANSWER ... to="<label>"`).
  An `ask` without `--as` takes the label of the tail this same session runs on the board (its `CLAUDE_CODE_SESSION_ID`, matched to a listener of the board's folder or a folder above it), so a Claude session that tails as « Claude » gets its answers alone without repeating the label.
  Only when no tail of the session listens there, or the session tails under two labels, does the ask go to every tail; `ask` prints `as <label>` when it carries one.
  A reaction on a message signed with `--as` carries `for` and reaches that agent; its `to` stays the message reacted to.
- **Replies are signed.** `say --as "<label>"` writes the reply under that label (`who` and `from`), and the drawer shows it, in the message head and in its toast; `--to "<label>"` names who the reply answers (`re`), shown as « Hermes (Salt) → Claude ».
  A `say` without `--as` is Claude's, as before.

**The label is the address.** The drawer offers exactly the label each tail gave with `--as`, so each agent uses one label everywhere: in its tail, its `say` and its `ask`.
Give every identity a stable `--id` too: two sessions with the same label and no `--id` share a mark and would take each other's events.

Claude, from a Claude Code session (a Monitor on the tail):

```bash
bun ../Tools/Live.ts tail <dir> --board <board>.html --as "Claude" --id soushai-<slug>
bun ../Tools/Live.ts say <dir>/<board>.html "<reply>" --as "Claude"
```

Hermes, from their terminal (a persistent tail into a log, and their watcher re-armed after each reply; the watcher reads a header line `SEND`, `CHAT` or `ANSWER` and the `MORE`, `FILE` and `ZONE` lines after it, which the `to=` field does not change). `<hermes-home>` is Hermes's home directory: the log sits under its `cache/niceboard/`, the watcher is its `scripts/niceboard_wait.py`:

```bash
bun ../Tools/Live.ts tail <dir> --board <board>.html --as "Hermes (Salt)" --id hermes-<slug> >> <hermes-home>/cache/niceboard/hermes-<slug>.log
python3 <hermes-home>/scripts/niceboard_wait.py <hermes-home>/cache/niceboard/hermes-<slug>.log
bun ../Tools/Live.ts say <dir>/<board>.html "<reply>" --as "Hermes (Salt)" [--to "Claude"]
```

`your agent config directory` is a symlink into the repo, so both agents run the same `Live.ts`.
Tests: `Tools/Live.multiagent.test.ts`, which also parses the tail the way Hermes's watcher does.

## Who is listening

The bar gets no new text: it is already full on a board with many sections. Send carries a small dot, green when a session listens and a grey ring when none does, and the Claude tab in the bottom-right corner carries the same dot; the top of its drawer says who listens and since when, and opens on the detail (one line per listener: its label, short session id, the folder it was started from, when it started, its last beat). While a session listens, "copy my answers" is hidden, since Send carries the answers; when none does, it comes back as the fallback.

Each running tail writes `.live/listeners/<pid>.json` every 2 seconds and removes it on a clean stop (SIGTERM, SIGINT, SIGHUP). A tail that crashed, was killed hard or whose Monitor expired stops beating, and a beat older than 8 seconds (`STALE_MS`) counts as gone, so the page turns grey within about 11 seconds at worst and at once after a clean stop. A new tail removes beats that old before writing its own. The file holds the label, the short session id, the basename of the tail's working directory, the boards it is bound to (empty for a folder-wide tail) and two times; the endpoint returns those fields and nothing else, and `?f=<board>.html` narrows it to the tails bound to that board plus the folder-wide ones (the page always asks with its own board), behind the same `Host` and `Origin` guards as the rest of `/live/`.

**Name the tail.** `--as "<label>"` sets the line they read, for instance the task the session is on. Without it the label is the basename of the directory the tail was started from and the first 8 characters of `CLAUDE_CODE_SESSION_ID`, as in `myrepo · a9409a98`, which matches the session id Claude Code shows.

### Asking for a session: the launch queue

With nobody listening, the pill offers `Start a background session here`.
On a page a host frames (marked `live-host-start`, as SoushUI does) the button fires the `live:start-session` window event and the host does the rest.
On any other page served by Live.ts, the button leaves a request in a queue file beside the board, `x.html` keeping `x.launch.json`, which a host reads and empties.
Live.ts starts nothing itself: it keeps the request, a host takes it and starts the session, and the pill reads the outcome back (`start asked, waiting for a host`, taken, launched in a terminal, refused with why, expired).
The state machine is `Tools/shared/launch-queue.ts`: `none`, `pending`, `taken`, `launched`, `refused`, `expired`; one request per board, and a second ask while one is pending or taken returns the same request.
A request nobody takes in 10 minutes (`LAUNCH_TTL_MS`), or one taken and never finished in that time, expires, and the pill offers to ask again.
- `POST /live/launch?f=<board>` leaves a request. An optional body `{ "source": "<repo-relative .md>" }` names the board's source; an absolute path, a `..` or more than 500 characters is dropped and the answer carries a `note` saying so.
- `GET /live/launch?f=<board>` is the state. A read never writes: an overdue request is shown as `expired` and the file is left as it was.
- `GET /live/launch/pending` lists every waiting request of the served folder and its board folders, with `board` relative to the served folder and never an absolute path.
- `POST /live/launch/take?f=<board>&id=<id>&by=<host>`: the first take of a pending request wins, any other gets 409.
- `POST /live/launch/done?f=<board>&id=<id>[&by=<host>]` with `{ "terminal": "<name>" }` or `{ "refused": "<why>" }` finishes a taken request; with `by`, only the host that took it may.
The writes (ask, take, done) need the drawer secret like every other write, and the reads do not.
Writes hold an exclusive lock file (`x.launch.json.lock`) around a read-modify-write and rename a temp file over the queue, so two processes never interleave and a reader sees the whole old state or the whole new one; a lock whose owner is gone, or older than 5 seconds, is broken.
Tests: `Tools/Live.launch.test.ts` (transitions, routes, the two-process race, the secret, the pill's states) and a file not included in this pack (the host page's event).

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
With the drawer on, a `board-reply` block keeps its reply box beside the drawer's chat (demo#561, superseding the 2026-11-15 rule that the chat took its place): the box is the message they write in their own words, the chat is where they talk to Claude, and the two share the right-hand column.
The box's Ctrl+Enter is the board's Send (`window.liveSend`).
A page built before #561 may still carry `window.BRAINSTORM_CHAT_HINT`, which `chatHint` in `Tools/Live.ts` reads as the chat field's placeholder; a page built since asks for none.

**Parts of the board in the chat**.
The reader can drag any sticky, decision card, section, figure, compare, table row, or PR diff line or file header into the drawer, from the grip that appears at the part's top left (`Tools/shared/chatref.js`, contract in `Format.md` § Parts of the board in the chat).
It waits in the field as a chip and goes out as one line per part, `[label](board#anchor)`, ahead of the typed words, where `board` is the board's served path and `anchor` the part's id or, for a PR line, `path:line`.
**Read each such line as a pointer to that part**: open the board's source or the page at the anchor before answering, the way a `FILE` line is read.
A link to the same board in my reply moves the page to the part (the drawer's own link handling); on a PR board the bare `#path:line` or `#path` of a changed file is read as `#f=path:line`, so those links land too.

My replies are no longer corner toasts. The Claude tab opens a drawer on the right that holds the whole conversation, their messages and mine, oldest first, with a count of the messages not yet seen on the tab (and in the browser tab's title, `(3) <title>`; see Unseen messages below); a reply that arrives while it is closed also shows as a toast, dismissed by a click anywhere on it. The drawer has its own chat field for general comments, the ones about no card or pin: Enter (or Ctrl+Enter) sends it as a `CHAT` event, Shift+Enter is a new line: a chat is the one input where Enter sends; Ctrl+K opens the drawer with the cursor in it from anywhere on the board, and closes it again when it is open, wherever the focus is (an open search is closed with it, as Escape does); Ctrl+Shift+Enter stays the board's Send, kept in `<board>.replies.jsonl` with `who: "you"`, and never written to the answers files. Answer it with `say`, like a send.

**Unseen messages**.
A message of the session is new until the reader has seen it, and opening the drawer no longer reads anything.
It counts as seen when all of this held for about one second: the drawer is open, the tab is visible (`document.visibilityState`), the window has focus, and the message itself was in the drawer's viewport (an `IntersectionObserver` on the thread: at least half of the message, or half of the viewport when the message is taller than that).
Losing any of them during that second starts it over.
Each message is judged on its own, so an open drawer in a background tab marks nothing, and neither does a message scrolled out of view; scrolling to the bottom does not mark what sits above.
Only the session's messages and questions are counted: their own never are.
In the chat, a new message has an accent stripe and a `new` pill (`nouveau` on a `lang: fr` board) in its header line, and a `New messages` divider (`Nouveaux messages` in French) sits right above the first one.
While that first one is out of the viewport, a jump control above the chat box reads `↓ 3 new messages` (`↑` when it is above the view) and brings it into view; it is hidden the rest of the time.
Each marker clears the moment its message is seen: the pill and the stripe go, the divider moves down to the next new message, then goes.
The badge on the drawer tab and the `(n)` in the browser tab's title count only the messages not yet seen.
Seen state is kept per board in localStorage, `brainstorm:<served file name>:v1:seen` (the served name, not the key baked at build time, so a rebuild moved over the served file keeps it), as an array of message ids, so a reload keeps it; ids the thread no longer holds are dropped at each write, and an ephemeral page (`?ephemeral`) keeps it in memory only.
A board whose baked name differed from its served name kept its ids under `<board key>:v1:seen`: when the served key is still empty they are copied into it once, so the upgrade does not bring every message back as new.
The older `<board key>:v1:read` mark is still read, never written: a message at or before it stays seen.
The drawer's search does not find the pill or the divider: they are not part of the conversation's words (`data-nosearch`).
Nothing here opens a native dialog.
The judging is one shared module, `Tools/shared/seen.js` (`NB.seen.create({ root, jump, storage, key, persist, legacy, labels, onChange })`) with its styles in `shared/seen.css`, inlined by `Live.ts` beside `chatsearch.js`, so another board's thread can reuse it.
Colours: the pill, the divider and the jump control keep the theme's ink, over the panel or over a tint of the accent in it (`Tools/shared/seen.contrast.test.ts` holds 4.5:1 on every project theme).
Tests: a file not included in this pack (the module, with a mocked `IntersectionObserver`, fake timers and a hidden or blurred tab) and a file not included in this pack (the drawer: markers, divider, jump, badge, title, storage).

**Dictation**.
A small microphone icon button sits in Send's own column, under the Send button, with the language as a discreet text chip (`FR` or `EN`) beside it, so the composer gains no row and the text box keeps its full height; the same module mounts, first in the action row, on every Threads reply box (`Tools/shared/dictate.js`, mounted by `Live.ts` on the chat and by `Tools/shared/threads.js` on each box it draws; its colours are the drawer's own tokens, so every theme follows).
The text lands in the box at the caret, fires `input` so the draft is kept like a typed one, and is never sent by itself: Enter still sends in the chat.
Keys, while the box has the focus: the button toggles (press to start, press to stop); Ctrl+Shift+Space toggles the microphone. There is no push-to-talk: Space only types a space.
A short tap still types its space, the space a hold typed is taken back, and the key's auto-repeat never types.
A hold released before 700 ms of recording (`LIMITS.short`: a space rested on while typing) is typing, not dictation: the recording is dropped unsent and unsaid, the microphone released, and the space comes back; so does the space of a hold released while the microphone was still starting.
It stops by itself at 120 s and transcribes; the timer on the button turns amber in the last 15 s.
The button shows recording (a tinted icon with a running timer) and transcribing (a spinner).
No partial text is shown in this version: the text arrives once, after stop.
The language spoken is the page's (`html lang`, else `body data-lang`, else `en`), switched with the language chip (one click) and remembered per board in localStorage (`<board key>:v1:dictlang`); a French clip comes back in French and an English one in English, never translated.
The model is `small` unless the board's setting names another: when more than one model is in the cache, a right-click on the microphone opens a small menu of them (the tooltip says so), remembered per board (`<board key>:v1:dictmodel`).
The same menu holds the engine: `Local (stays on this machine)`, the default for every board and every reader who never touches the setting, or `ElevenLabs Scribe (the clip leaves this machine)`, remembered per board (`<board key>:v1:dictengine`, and only the exact value `scribe` counts).
Choosing Scribe is that click and nothing else; the drawer then says each clip leaves the machine, a `Scribe` word sits beside the microphone with the same tooltip, and the microphone's own tooltip names Scribe. A Scribe with no key is listed disabled, its tooltip the reason.
With one model cached and a server that offers no engines there is no menu and nothing else in the composer.
A refused microphone is a line in the drawer in the page's language, never a native dialog.
A Threads redraw that replaces a reply box stops a recording going into it (`NB.dictate.cancel`), so the microphone never stays open into a detached box.
Words that arrive after their box was redrawn go into the new box of the same thread; if it is gone they join the thread's draft, and without a thread they are kept in localStorage (`<board key>:dictation:kept`), never dropped.
**Privacy line: with the local engine, the audio and the text never leave this machine.**
The page talks to the board's own live server and to nothing else (`Tools/shared/dictate.js` makes no other request, opens no socket and uses no browser speech service), and by default the server runs faster-whisper locally through a local faster-whisper wrapper, `uv run --quiet extract-transcript.py <clip> --model small --format txt --language fr --output <dir>`, offline (`HF_HUB_OFFLINE=1`).
ElevenLabs Scribe is the one cloud engine, opt-in per board, following the user's rule for meeting audio: local by default, cloud Scribe only when chosen.
It reuses the ElevenLabs client of the sibling `Transcribe` folder (`scribeRequest` in `Transcribe/Tools/Transcribe.ts`, loaded on first use: a copy of Niceboard shipped without that folder keeps the local engine, and its probe says Scribe needs it), undiarized, with the key `ELEVENLABS_API_KEY` from the environment or the `.env` of the Claude home (`your agent config directory` by default) and `~/.env` (`NICEBOARD_SCRIBE_ENV_FILES` overrides the files, colon-separated); the key travels in a header and never appears in a URL, an answer or a log.
Neither engine falls back to the other.
The route is `Tools/transcribe.ts`, in `liveResponse` beside `/live/attach`:
- `GET /live/transcribe?f=<board>[&model=small][&engine=local|scribe]` is the probe the drawer asks on load: `{ ok, reason?, engine, engines: { local: { ok, reason? }, scribe: { ok, reason? } }, model, models, max, langs }`, where `ok` and `reason` are the asked engine's (local when none is named). When uv, the wrapper or the model in the Hugging Face cache is missing, or Scribe is chosen and has no key, the microphone shows disabled and its tooltip is the reason. The probe never calls ElevenLabs.
- `POST /live/transcribe?f=<board>&lang=fr|en[&model=small][&engine=local|scribe]` takes the clip as its body (it needs the secret the served page carries, like every write, and keeps the 2 MB body cap: 120 s at 32 kbps is 480 KB) and answers `{ ok, text }` whichever engine ran.
Arguments go to the local engine as an array, never through a shell, engine, language and model come from fixed lists (any other engine is a 400 before anything runs), and the clip lives in a temporary folder under a timeout (`NICEBOARD_STT_TIMEOUT_MS`, 180 s by default), which stops the engine's whole process group: SIGTERM, then SIGKILL after 2 s, so faster-whisper is not orphaned when uv is killed.
An engine that ends well and writes no text heard nothing: the answer is `{ ok: true, text: "" }` (the drawer says nothing was heard) and no clip is kept.
The clip is deleted once the text is back; when the engine fails or times out it is kept in the board's `attachments/` folder and the answer names it (`kept`), so the words are not lost.
With Scribe, a missing key (503, the error names `ELEVENLABS_API_KEY`), a refusal or an unreachable Scribe (502) and a timeout (504) keep the clip the same way.
Tests: `Tools/Live.transcribe.test.ts` (T1 the route against a fake engine and a loopback Scribe mock, never the network, T2 the served drawer with a fake MediaRecorder, T3 the real engine) and `Tools/shared/dictate.test.ts` (the module: keys, timer, limits, language, engine, Threads).
T3 runs by hand: `NICEBOARD_STT_E2E=1 bun test Tools/Live.transcribe.test.ts` (about 10 s and 600 MB, the `small` model must be cached).

**Search in the conversation**.
The drawer's header holds a search button, and under it the search field, hidden until asked for. Ctrl+F opens it while the focus is anywhere in the drawer, the chat box included, and `/` opens it when the focus is in the drawer but not in a box (in the chat box a `/` still lists the skills); the browser's own Ctrl+F is kept back only then, so everywhere else on the board it finds in the page as before.
Escape closes the search and clears its marks before it closes the drawer: a second Escape closes the drawer.
Typing highlights, as you type, every match in both sides of the conversation, their messages and the session's, and the field's count reads `3 / 12`, or `0 / 0` when nothing matches.
Enter goes to the next match and Shift+Enter to the previous (the two arrows beside the count do the same), wrapping at the ends, each one scrolled into view; the current match has the stronger tint and an outline, the others the lighter tint.
Every match keeps the theme's ink over a tint of its accent in its panel, never an ink picked against the accent: `Tools/shared/chatsearch.contrast.test.ts` holds the ratio at 4.5:1 on every project theme.
Matching is loose on case and accents, both ways: « decision » finds « décision » and « DÉCISION », and a decomposed accent counts too.
The query is read as typed, never as a pattern: `a.c(` is those four characters.
A message that arrives while the search is open is searched too, and the reader keeps their place among the matches.
The search reads the rendered text and changes nothing else: a match is wrapped in `<mark class="nbs-hit">` inside the text node that holds it, so the bold, the quote, the list and the code of a message stay exactly where they were, and closing the search gives back the very markup it found. The header line of a message (« Claude · 21:29 »), buttons, boxes and code the drawer draws as controls are not searched, and a match that would cross two elements (`a <b>b</b>`) is not found, since each text node is read alone.
The search box keeps no draft: a search or filter box is exempt from the localStorage rule below, and its query is never stored.
The feature is one shared module, `Tools/shared/chatsearch.js` (`NB.chatsearch`: `fold`, `matches`, `mark`, `clear`, `create({ root, input, count })`), inlined by `Live.ts` ahead of the drawer script, so any other board's thread can mount it on its own container with its own input and count.
Tests: a file not included in this pack (the module), `Tools/shared/chatsearch.contrast.test.ts` (the colours on every theme) and `Tools/Live.chatsearch.test.ts` (the drawer's header, keys, count, stepping, markdown intact).

**Every box in the drawer keeps its draft in localStorage**.
The chat field and each ask card (its picks and its own-words box) save on every change through the one helper, `shared/drafts.js` (`NB.drafts`), under the board's key: `brainstorm:<file>:v1:chatdraft` and `brainstorm:<file>:v1:askdraft:<id>`, so two boards or two questions never share a draft.
A reload gives the draft back (the chat's opens the drawer on it), a box emptied by hand drops its key, and a draft is forgotten only once the server took the message or the answer: a refused or failed send keeps it, in the box and in storage.
The zones waiting on an attachment are kept the same way, per attachment, with their label and comment (`<key>:zones:<path>`, listed in `<key>:zones`), beside the file chips (`<key>:files`) and the words of a zone box still open (`<key>:zonebox`).
A reload gives each back as a chip, the open box's words as the zone they were typed for.
When the message goes, the chips become marker lines in the chat box, whose own draft keeps them until the server takes the message, and the zone keys are dropped.
An `?ephemeral` view reads and writes no draft, and a browser that refuses storage leaves every box working, unsaved.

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
**A long paste is a file too**: a text of 12 lines or more, or 1500 characters or more, pasted into the chat box is stored as `attachments/<board>-pasted-text-<YYYY-MM-DD>-<HHMM>.txt` and waits as a chip "Pasted text · N lines" (hover shows its first lines, a click opens it above the chips, the × removes it); a shorter paste, a paste during an IME composition, and a paste with Ctrl+Shift+V (Cmd+Shift+V) stay words in the box.
The message carries one marker line, `[text: Pasted text · N lines](attachments/<file>)`, and the tail gives the session a `FILE <absolute path>` line for it, so a 131-line thread costs a three-line `CHAT` and one `FILE`: read every `FILE` before answering, a pasted text included.
In the conversation their message shows the chip with a disclosure arrow, and a click opens the whole text under it.
A text the server cannot store goes into the box as words, so nothing is lost.
Details and the shared module: `Format.md` § Pasted text.
**Ask Claude about this** on a part of a diagram also attaches the drawing cut around that part, the node with its edges, as an SVG image.
In the drawer an image shows as a thumbnail that opens in the zoom viewer (zoom, pan, Esc), above the drawer (z-index 415 over its 410, while a board's own diagrams keep the viewer under it), so the drawer never hides the image, and Esc closes that viewer before the drawer; an SVG only ever inside an `img`; any other file is a chip that opens in a new tab; files are served with `nosniff` and a sandbox CSP, an HTML file included, which is never served as a board: `attachments/` is never a board folder, so its pages are not listed and no live endpoint takes one.
**Zones on an image** »).
An image from the drawer opened full screen has **annotate a zone** (key `a`): the reader drags a rectangle, writes what is wrong there (Ctrl+Enter keeps it, Esc cancels without closing the viewer), and the zone waits as a chip, editable or deletable from its own box, until the message goes.
Several zones go in a row: after **keep the zone** the viewer is ready for the next one, until Esc; each can carry a short label (bug, idée, question, à revoir, or any words), shown beside its number.
**send N zones** in the viewer bar, or Ctrl+Shift+Enter in a zone's box, keeps that zone and sends the batch with whatever the chat box holds, and the viewer stays open.
The message carries it as `[zone: x,y,w,h · <label>](attachments/<file>) <comment>`, the ZONE line ending with `label="<label>"`, or `[zone: x,y,w,h](attachments/<file>) <comment>` without one, in fractions of the image so it names the same pixels at any zoom; the drawer shows it on its image, and the viewer draws every zone of that image, numbered.
**To show them an image**, put it in the board's folder and add it to a reply: `bun Live.ts say <board> "<text>" --image <path>`; a path outside the board's folder is refused, so copy a capture there first.
**A link to the board itself moves within it**.
In a reply, `[label](#<id>)` or the board's own address with a hash scrolls to that element on the open page, flashes it and moves the address's hash as a click on it would, so a page listening for hashchange still hears it (`#iss-<id>` names an issue's row and opens its panel, every time the link is followed, even when the address already ends with that hash); a closed `<details>` around it opens first.
A hash that names no element on the page is the page's own route (`#t=<seconds>` on a meeting, `#map-<id>/<level>` on an architecture map, a PR board's tabs), and the click goes through untouched: a bare `#…` moves the hash in place, which a page listening for hashchange answers (a PR board's tabs), and the board's full address opens in a new tab as it did before, where that page reads its hash on load.
An id that the light and the dark copy of a diagram both carry (`my-svg-entity-…`) goes to the copy the current theme shows, and the page does the same when it opens on such a hash.
A link to the board itself scrolls in place when its anchor names an element on the page, whether it is the full address, the address with a query, or a relative `#…`; otherwise it opens as before.
A link in the board's own content that names the board by its address follows the same rule (`Format.md` § Links to the board itself).
A link to another board, another port or outside still opens a new tab.
A server started before a change to this behaviour keeps serving the old page script until it is restarted, since `serve` reads `Live.ts` once at start.
An id the page holds but does not show (inside another tab's panel) is named as hidden rather than missing, and a click with Ctrl, Cmd or Shift keeps the browser's own meaning, a new tab or a window.

**A forge link in the drawer gets its hover card** (demo#751). A PR, issue, MR or milestone link in a `say`, or in a chat message of the reader's, shows the card a link on the board shows, once `gh` has read it.
The message is written first, then `say` (or the server, for a chat message) starts `bun Live.ts cards <url>...` detached, so neither waits on the forge; it reads the links read-only into the hover-card cache, each call given up after 8 seconds.
The page asks `GET /live/cards?f=<page>`, which reads that cache only, behind the same `Host` and `Origin` guard as every `/live/` read, for a few polls after the thread changed.
A link `gh` cannot read shows nothing, and the message has already arrived.
Format.md § Hover cards on PR, issue and milestone links has the card itself.

**How my replies read in the drawer**. The drawer is the board's conversation, not the terminal, so a reply there is written for the board: open with a short summary in the board's own terms (what they asked, what the board does now), then say plainly what changed, with as much detail as they need to find and try it (which button, which view, which key, which file). No banner, no `VERIFY` block, no closing voice line: those belong to the terminal. Bold, inline code, markdown links and bare URLs render, and links open in a new tab. **Every PR, issue or commit a session names in the drawer is a markdown link to its forge URL**, `[#181](https://github.com/owner/repo/pull/181)` and never a bare `#181`, and so is any page named.

**A chat reply talks, it does not file a report**. A `CHAT` is a conversation: answer the way a peer at the table would, in full sentences, picking up what they said and their tone, saying what I think and why, and asking back when something is worth asking. The terminal's length cap and telegraphic register do not apply in the drawer; a status receipt ("folded, rebuilt") is fine after a Send, never as the whole answer to something they wrote in their own words. The balance they asked for the same evening (21:33): natural sentences first, markdown where it helps them scan (a list of steps, a link, a bolded decision), and short when short is all the moment needs; length follows what they wrote, not a fixed register.

**Working.** `status` puts a line in the drawer, `Claude is <doing>…`, and pulses the tab's dot until my next `say`, or for 3 minutes. Without a status, the page infers it: a message or a received send newer than my last reply, under 3 minutes old, reads as me working on it, but only while a session listens: with nobody listening nothing is reading, and the dot says so. An explicit `status` is always shown.

**A question in the terminal is announced in the drawer first**. Before a session asks them something in the terminal (a choice, an approval, anything it waits on), it says so with `say` on the board they are using, in one line naming the question, so they know the process is blocked and where to answer instead of waiting on a board that has gone quiet.

**Better still, ask the question in the drawer**. `ask` puts it on the board they are using as a card: a header chip, the question, 2 to 4 options each with a line saying what it changes, one pick or several with `--multi`, and a box for an answer in their own words, where Enter is a new line and Ctrl+Enter sends. The card opens the drawer, holds a reload back while they are choosing, and keeps their choice through a redraw and, in localStorage, through a reload, until the answer is taken. Their answer is checked against the options, kept in the conversation, and arrives on the tail as one event, `ANSWER <time> <board> <id> <n> lines` followed by `MORE picked: a | b` and `MORE other: <their words>`. `ask --wait` blocks until it does, the way AskUserQuestion blocks in the terminal, and prints the same lines, so the session reads the answer exactly where it would have read the terminal's. A question is answered once. A second answer is refused.

## The reader's words, and what vouches for them

A drawer message from the reader reaches a session as a Monitor event from `Live.ts tail` (`CHAT <time> <board> <n> lines`, then one `MORE` line per line of the text).
The event text alone proves nothing about who wrote it, since another session's text can quote it.
The one record of what the reader typed is `<board>.replies.jsonl`, which the skill's own server writes for every message the reader sends from the drawer.
A session that is about to act on a message as the reader's word (a merge grant is the case that matters) checks that record: the same text, written by the reader (`who: "you"`), at the time the event names and within two minutes of now.
Only a `CHAT` event can be checked this way: a `SEND` writes the answers file, never a reply, so nothing could vouch for it.
A board name found in two places is ambiguous and vouches for nothing.
The replies file is written by the drawer's own server, so this proves the message agrees with the drawer's files, not that the reader typed it.
On its own this does not close the forgery: any local account or process that can reach the drawer address, or append a `who:"you"` line to the file, can forge it.
It lands together with the drawer secret and the signed records, never before them.

### The drawer secret and signed chat

Every write to a `/live/` endpoint (`send`, `state`, `sent`, `answer`, `correct`, `attach`, `pr/viewed`, `launch`, `launch/take`, `launch/done`) needs the per-user secret in the `x-live-secret` header; without it, or with a wrong one, the endpoint answers 403 and writes nothing.
The secret is 64 hex characters, created once on first use in `$XDG_STATE_HOME/niceboard/drawer-secret` (else `~/.local/state/niceboard/drawer-secret`), mode 0600 in a 0700 folder, outside every repository.
`NICEBOARD_DRAWER_SECRET_FILE` names another file; every test sets it to a temp file so none reads or creates the real one.
The served page carries the secret and its `fetch` wrapper adds the header to same-origin POSTs only, never to another origin.
A board tab opened before this change has no secret until it is reloaded, so its writes get 403 until then.
A chat message from the reader is recorded with `kind: "chat"`, the board name, the real path of the board's folder and a signature: an HMAC-SHA256 over `["chat", folder, board, time, who, text]`.
The folder and the board are signed in, so a signed line copied into another board's replies file, or into the same-named board of another folder, does not verify there.
Moving or renaming a board's folder therefore makes its earlier chat lines unverifiable.
The drawer's own history (`/live/replies`) draws a line that says it is the reader's only when it verifies where it sits, and a session that reads the replies file to act on a message checks the same signature.
A line from before this change (signed over time, author and text only, with no `kind`, `board` or `folder`), and any line with no signature, a wrong one, or one edited after signing, is not drawn as the reader's and is not taken as their word.
Such a line stays in the file; it is never deleted.
Lines from the assistant carry no signature and are drawn as before.
With no secret on the machine nothing verifies, and no reader creates one: only the server, when it serves a page or records a message, does.
Limit, stated plainly: the secret reaches the reader's browser through the served page, which is on a loopback port, so any local account or process that can open that address can read the secret out of the page and forge a message.
This raises the bar from one request to a deliberate extraction; it does not close the same-machine case.

### A session does not write as the reader

To answer on a board, a session uses `Live.ts say`; it never posts to the `/live/` write endpoints itself and never writes a `*.replies.jsonl`, since those words would be recorded as the reader's.
`say` posts nothing as the reader and never names the file, and the tail only reads.

### Signed answers

An answer from the reader to a question card (`ask`) is recorded signed as well: `kind: "answer"`, the question's id, the board, the real path of the board's folder, the time, the reader's picks and own words, a digest of the question it answered, and an HMAC-SHA256 over all of that with the drawer secret.
The digest covers the question's id, header, words, options and whether it takes several picks, so an answer is an answer to that question and no other.
It counts (to `ask --wait`, to the tail's `ANSWER` line, to the already-answered check and to the card the page draws as answered) only when its signature verifies, it names this board and this folder, and every question that bears its id is the one it answered.
A question put under the same id later, a rewritten header, another folder's board of the same name, or an edited pick or time makes the answer unverified.
An unverified answer is left out of `/live/replies`, so the drawer never draws a card as answered by it, and it does not block a real answer: the card stays open and the reader can answer it.
The tail's `ANSWER` line is printed from the signed record, not from the event line, with the signed time, once per answer; an `ANSWER` line forged into `.live/events.log` prints nothing.
An answer written before this change, and any unsigned or hand-written one, is unverified: a question answered before this lands shows as unanswered again and can be answered once more.
Moving or renaming the board's folder reopens its answered questions for the same reason.
The signature does not make the same-machine limit go away: the secret is readable by any local account that can open the served page.

## Folding a send

1. Apply it to the source exactly as a pasted answer would be: the owning skill's rules hold, including that a note on a card binds.
   A send that is their own draft for someone else (a comment, a reply) is folded with every placeholder in it filled (your own rules file § human communications), so what they copy is the board, never the drawer.
   On a served board the corrected text goes through `Live.ts correct` into the reply box and its sent zone (`client work/Workflows/FactsBrief.md` § What comes back), with no zone written into the source.
   A source zone `## Your reply, corrected` is kept only for a board not served live.
   On a board with a `board-curriculum` block, the `### Modules` lines fold with the command, not by hand: `bun Tools/curriculum/fold.ts <source.md> --answers <send.md> --author "<who wrote it>"` (or the send on stdin; `--dry-run` shows the change and writes nothing). It edits only the status and note lines of the modules answered, refuses what it cannot edit safely and says why, and replaces the source by a rename, so it is never left half written. Exit 1 means an answer was missing or rejected, and the answers that did fold are still written: the last line says how many (`written: 2 of 3 answers folded into ...`, or `nothing written`). Exit 2 is a usage or file error, and nothing is written. Without `--author` it signs with git's `user.name`, and refuses when there is none. Answers piped on stdin are read only when `--answers` is not given, and never from a terminal. Answers with no `### Modules` section are a failure (exit 1), never an empty success. Two folds run at once on one source keep only the later one's write, and a fold killed between its write and its rename leaves a hidden `.<source>.fold-<pid>.tmp` beside the source, safe to delete.
   **A question on a `board-questions` board (issues, implementation, requirements) is settled in the source as part of the fold, never left to a prose note in its `context`.**
   For each question the send answers, write the option they picked into the item's `picked` (its index in `options`, as a decision's `picked` on the architecture board) and, when they wrote words, those words into `answer`, their own, corrected for typos only; a question no option fits gets `answer` alone.
   An answer to the question in a thread or a note is their answer too: it is recorded in `answer` the same way. A question they left unpicked and unanswered stays open.
   Then the rebuild shows it decided, counts it out of the open questions and no longer exports it as unanswered (`niceboard/Format.md` § The issues template, Settled questions).
   `picked` out of range fails the build with the line to fix; read that message before saying the fold is done.
2. Rebuild the board **to the same path** with the Build workflow. The page polls its own version, fetches the new build and patches it into the open page, zone by zone, so what they are typing, their focus, their scroll position, open popups, the drawer and their stored state are never touched. Only zones whose content changed are morphed; pins, taken marks, the tray and the layout are redrawn afterwards; every sticky from the source takes the new text (they do not edit those, they comment on them). A change that cannot be patched safely falls back to a reload, which waits until they are idle (nothing focused that takes text, nothing typed for five seconds, no chat draft): the runtime or the styles changed, a card was reworded or gained or lost an option, or a card, sticky block, figure or sketch was added or removed. The patch is a small DOM morph inlined in the live layer, offline, with no library. After either path the page badges what the rebuild added or changed and what is still waiting from earlier builds (Format.md § What changed since the last build). The marks ride on the elements as `data-new="<content hash>"`, never in a script, because a script that differs between builds forces the reload.
3. `say` one line on that board: what was decided, what changed on the board, what is waiting on them next. It lands in the Claude drawer. For a long fold, set a `status` first so they see the work in progress.
   A revision they ask for is folded the same way, into the same source and the same page, never into a new versioned board (`SKILL.md` § Constraints that bind every niceboard).

When the rebuilt page loads it keeps everything they wrote. Picks are not marked taken on a card still on the board, so the next send carries them again: fold idempotently. A settled answer does not come back, though: a send also records each card's answer as it left (pick and note, under `c:<question>`), and when a rebuild removes that card, rewords its question or drops the picked option, an answer a send carried and that is unchanged since is dropped from the moved-comments tray instead of entering it. An answer they changed after its Send still enters the tray. Stored picks, notes and comment pins on a card follow its question when cards are added, removed or renumbered. Nothing is dropped when a board changes under them: a pin on a zone is anchored by the zone's stable key (the slug of its heading, `data-zk`), so zones added, removed or reordered do not move it, and a renamed zone is found again by the words the pin was left on. A pin or card whose place is gone, a card whose question was reworded or removed, and a pick whose option text changed, are listed in a "Comments whose place changed" tray at the top of the board with their stored words, zone or question, and the option they picked. An edit of a source sticky stored by an older page is ignored: it is neither shown, listed nor exported. Each is editable and deletable there, and each still goes out with the answers (as `### Cards whose question or answer changed` for cards).

## Keeping the board

Folding a send or a chat maintains the whole board as one current state.
It never appends to it.
the user, 2026-11-22, on the Hermes board: « Tu es sencé bien entrenir le board pardis ! Pas just ajouter au fur et à mesure ! », « Mets à jours globalement, pas juste une nouvelle section noyée tout en bas. », « Le board a besoins doit être claire en tre Hermes et CLaude », and, pinned on a card they had already answered twice by comment, « Tu te fous de moi !? ».

- **A decision they made anywhere lands where decisions live.**
  They can decide by a pick, a comment, a pin or a chat line.
  The card or sticky that asked is removed or merged into the fact; a card the reader has answered never keeps asking.
- **What a decision made stale is rewritten or removed.**
  Duplicates merge.
  Dated update notes fold into the sections they describe; they are never stacked at the top or bottom as a log.
- **Every passage says whose voice it is** when more than one agent or harness has written on the board.
- **Their words stay verbatim.**
- **One writer per board source at a time.**
  A second writer's fold overwrites or conflicts with the first's.
- **Sticky pins follow the sticky's position in the source (#693).**
  Inserting a sticky above a pinned one moves their pins, so until #693 is fixed, add a new sticky after the last pinned one in its section.

## A second copy of what they write

A browser can lose its storage (a cleared profile, a crash, a private window), and a note typed there is gone. So a served board keeps a second copy on the server. Every save of the board state is pushed to `POST /live/state?f=<board>.html`, about one second after the last change (and at once when the tab is hidden), never under `?ephemeral`. The server keeps `<board>.state.json` (the latest, replaced whole) and appends `{at, state}` to `<board>.state-history.jsonl` for every change, skipping a state equal to the latest; both sit in the served folder, behind the same `Host` and `Origin` guard and board validation as everything under `/live/`. A push over 1 MB is refused, and a history over 8 MB is trimmed by age: every snapshot of the last 7 days and the last 20 whatever their age stay (past twice the cap, in bytes, the oldest of those go first).

A push over 64 KiB (counted in bytes, not characters) is sent without `keepalive` (the fetch spec refuses a larger keepalive body), and a push the server refuses or that fails shows a toast, "server copy not kept", so a board that has stopped autosaving is never silent. The Reset button empties the server copy too, so the next load does not put the cleared answers back from it. Under `?ephemeral` Reset touches nothing stored, neither the browser's copy nor the server's. The request body of the whole server is capped at 2 MB, and a `.plain.html` page is not a board for any of this.

**The server file is the record, the browser a cache**. The server embeds its latest snapshot in the page it serves, and the page applies it before the runtime reads storage whenever the browser holds nothing or an older copy by `savedAt`, with no click. An equal browser copy is left alone. A browser copy newer than the server's and different from it is pushed to the server at once on load, with no question asked: it is what they did last, and every earlier server copy stays in the history. There is no restore bar any more. It used to ask `Keep mine` or `Use the server copy` after nearly every rebuild, because the load itself makes the browser copy newer: the head moves picks to new cards and folds a send's record with a fresh `savedAt` and no push, and a save during load waits a second to push, while the check ran at once. A browser copy with no content is never pushed from the load. Under `?ephemeral` nothing is applied and nothing is pushed.

**The state follows the board across a rename.** A board compiled as `x.html` and rebuilt as `x.board.html` is one board: a read takes the newer of `x.state.json` and `x.board.state.json`, so a rebuild that changes output names (as on 2026-10-22 at 19:51, when the plain page took `x.html`) loses nothing. The browser's own key is derived from the output name and does not survive such a rename, which is why the server copy has to.

To recover their words without the browser:

```bash
bun ../Tools/Live.ts state <dir>/<board>.html [--at <iso>]
```

It prints their notes, picks, added stickies, pins (with their ids, marked when taken), moved cards and closing comment in the export format, from the latest copy or, with `--at`, from the newest snapshot at or before that time. The board's own `.html` must be beside the state, since it names the questions.

## Gotchas

- **`http://127.0.0.1` and `file://` are different origins, so they hold different answers.** Picks and notes live in the browser's storage for the origin the page was opened from: what they did on the `file://` copy is invisible on the live page and the other way round. Hand over one URL. When they have already answered on a `file://` copy, ask them to press "copy my answers" there and paste, rather than redo it.
- **`?ephemeral` checks touch nothing.** A probe opened with `?ephemeral` neither reads nor writes their stored state, and Send still posts, so a probe that presses Send produces a real `SEND`. Ignore it, or probe on a copy of the folder. The bar says so in bold from the first load ("nothing you write here is kept, a reload loses it"), and since 2026-10-15 the view is marked at a glance too: a red frame around the page, an `EPHEMERAL · nothing kept` badge that stays in view, and `[ephemeral]` before the tab title, on every board Live serves whatever its template (the live layer adds them where `BoardRuntime.js` does not run, demo#811), so a probe tab is never mistaken for their own. Never hand them an `?ephemeral` link to answer on, and close probe tabs when done.
- **Every POST the page makes declares its content type** (`text/markdown` for Send and chat, `application/json` for the server copy). A bare string body goes out as `text/plain`, which SvelteKit's CSRF check refuses from another origin as a form submission, so on the dashboard's boards host Send, chat and the server copy all answered 403 until 2026-10-13. `vite dev` skips that check: only the built server reproduces it. `Live.test.ts` holds the line.
- **A copied or renamed `.html` keeps the key it was built with**, here as on `file://`. Build to the path that is served.
- **The server and the tail write only inside the folder they serve**: `<board>.answers.md`, `<board>.answers-log.md`, `<board>.replies.jsonl`, `<board>.replies.round`, `<board>.replies.lock` while a round moves, the archived rounds `<board>.replies.<until>.jsonl`, `<board>.status.json`, `<board>.taken.json`, `<board>.state.json` and `<board>.state-history.jsonl` (the server copy of their writing) and `.live/` (the heartbeats in `.live/listeners/`, each tail's mark in `.live/marks/`, the receipts in `.live/received/`). Those files are the conversation; they stay in the repo's `.local/` with the board.

## Reactions in the drawer

A `REACT` line is the user speaking without words, and each reaction has a duty (`Format.md` § Reactions: the protocol, generated from `Tools/shared/reactions.json`).
A reaction marked owed holds the turn in BoardReplyGate until it is answered on the board, like a message.
So do a Send and an answer to a question card: any update the user makes on a board is owed a reply there, question or not.
The `SEND` event carries `folder` and a `sig` under its own `send` prefix, so the gate counts a Send only when it verifies for the folder and board it is read in.
A reaction counts only when its signature verifies: the drawer signs it with the drawer secret over its folder, board and time, the message it is on and a digest of that message's words, the emoji, and whether it is on (`Format.md` § Reactions: the protocol says why).
So a ✅ Go approves the words the message had when the user pressed it: a message rewritten afterwards, a reaction signed for another board or folder, a chat signature passed off as a reaction's, and a taken-back reaction appended again all count for nothing.
The gate words a reaction with the label from the protocol and the time and excerpt of the verified message, never with the unsigned fields of the replies line.

<!-- reactions:start (generated from Tools/shared/reactions.json by `bun Tools/shared/reactions.ts --docs`) -->
| Reaction | Label | Meaning | What the listening session does | Reply owed |
|---|---|---|---|---|
| ✅ | Go | approves what the message proposes (« j'approuve ce que le message propose ») | Execute what the message proposed, and record it as the reader's decision, quoting the message's time and excerpt. | yes |
| 👍 | Vu | read, nothing to do (« lu, rien à faire ») | No reply needed. | no |
| ✋ | Stop | pause what it announces (« mets en pause ce qu'il annonce ») | Stop what the message announced, and say on the board what was stopped. | yes |
| ❓ | Pas clair | re-explain, shorter (« réexplique, plus court ») | Answer that message again, shorter, on the board. | yes |
| 🔁 | Pas ça | not what I want, redo (« pas ce que je veux, refais ») | Retract it, and ask in one line on the board what is wrong. | yes |
<!-- reactions:end -->
