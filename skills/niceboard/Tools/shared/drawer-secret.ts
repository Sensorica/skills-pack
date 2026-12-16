/**
 * drawer-secret.ts: the per-user secret that tells a drawer write from the page apart from a blind one (demo#503).
 *
 * WHY: `Live.ts` records what the reader types in the drawer in `<board>.replies.jsonl` with `who: "you"`, and the merge
 * guard (`hooks/lib/board-chat.ts`) reads that file to decide whether a drawer message is the reader's word. Any process of the
 * same user could post to the endpoint, or append a line to the file, and be believed.
 *
 * What this does: the served page carries a secret and sends it with every write; the endpoint refuses a write without
 * it; a chat record the reader wrote carries an HMAC over its time, author and text, made with the same secret, which the hook
 * recomputes. A hand-written line or a blind POST no longer vouches.
 *
 * What it does not do, stated plainly: the secret reaches the reader's browser through the served page, and the page is served on
 * a loopback port, so any local account or process that can open that address while a server runs can fetch the page and
 * read the secret out of it, then forge a message. This raises the bar from one request to a deliberate extraction; it
 * does not close the same-machine case. Binding a session's own tools is the job of a PreToolUse guard that refuses a
 * post to the drawer and a write to a replies file, which is a follow-up to this change and not part of it.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const SECRET_HEADER = "x-live-secret";

/** Enforcement switch for tests that exercise the endpoints without the page. Nothing in a server ever flips it. */
export const drawerGate = { enforce: true };

/** Where the secret lives: one per user, shared by every server and by the hook that checks the signatures. */
export function secretPath(): string {
  // Outside every repository, so the secret can never be committed by accident.
  return process.env.NICEBOARD_DRAWER_SECRET_FILE ?? join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "niceboard", "drawer-secret");
}

const valid = (s: string) => /^[0-9a-f]{64}$/.test(s);

/** The secret, created on first use with a mode only its owner can read. */
export function drawerSecret(): string {
  const p = secretPath();
  try {
    const s = readFileSync(p, "utf8").trim();
    if (valid(s)) return s;
  } catch { /* not there yet */ }
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  const fresh = randomBytes(32).toString("hex");
  // Written whole to a private temp file, then linked into place: a reader never sees a half-written secret,
  // and when two servers race the first link wins and the other reads the winner's value.
  const tmp = `${p}.${process.pid}.${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmp, fresh, { mode: 0o600, flag: "wx" });
    try {
      linkSync(tmp, p);
      return fresh;
    } catch {
      try {
        const s = readFileSync(p, "utf8").trim();
        if (valid(s)) return s;
      } catch { /* fall through */ }
      renameSync(tmp, p); // the file held junk: replace it
      chmodSync(p, 0o600);
      return fresh;
    }
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** The secret if it exists and is well formed, never creating it. For a reader that must not mint one. */
export function readDrawerSecret(): string | null {
  const p = secretPath();
  if (!existsSync(p)) return null;
  try {
    const s = readFileSync(p, "utf8").trim();
    return valid(s) ? s : null;
  } catch {
    return null;
  }
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Whether the request carries the secret. */
export function secretOk(req: Request, secret = drawerSecret()): boolean {
  const got = req.headers.get(SECRET_HEADER);
  return typeof got === "string" && same(got, secret);
}

/**
 * The signature of a chat record of the reader's: HMAC-SHA256 over its kind, folder, board, time, author and text. The folder and the
 * board are in it so a signed line copied into another board's replies file, or another folder's board of the same name,
 * does not verify there; the kind keeps it from standing for an answer's signature (which starts with another word).
 */
export function signReply(rec: { at: string; who: string; text: string; board: string; folder: string }, secret = drawerSecret()): string {
  return createHmac("sha256", secret).update(JSON.stringify(["chat", rec.folder, rec.board, rec.at, rec.who, rec.text])).digest("hex");
}

/**
 * The signature of a Send of the reader's, as the `SEND` event of the events log carries it: the same fields as a chat record's, under
 * its own prefix, so a session cannot pass a Send's signature off as a chat line's, or the reverse (BoardReplyGate counts a Send from it).
 */
export function signSend(rec: { at: string; who: string; text: string; board: string; folder: string }, secret = drawerSecret()): string {
  return createHmac("sha256", secret).update(JSON.stringify(["send", rec.folder, rec.board, rec.at, rec.who, rec.text])).digest("hex");
}

/** Whether a `SEND` event is the reader's Send: its signature matches everything it says, and it names the folder and board it is read in. */
export function verifySend(ev: { sent?: unknown; text?: unknown; board?: unknown; folder?: unknown; sig?: unknown }, secret: string, where: { folder: string; board: string }): boolean {
  if (typeof ev.sent !== "string" || typeof ev.text !== "string" || typeof ev.board !== "string" || typeof ev.folder !== "string" || typeof ev.sig !== "string") return false;
  if (!where.folder || ev.folder !== where.folder || ev.board !== where.board) return false;
  return same(ev.sig, signSend({ at: ev.sent, who: "you", text: ev.text, board: ev.board, folder: ev.folder }, secret));
}

export interface ChatRec { at?: unknown; who?: unknown; text?: unknown; kind?: unknown; board?: unknown; folder?: unknown; sig?: unknown }

/**
 * Whether a record is a chat line whose signature matches everything it says AND which sits where it was written: the
 * folder and the board it names must be the ones the reader found it in. A line from before this change (no kind, board or
 * folder) is unverified.
 */
export function verifyReply(rec: ChatRec, secret: string, where: { folder: string; board: string }): boolean {
  if (rec.kind !== "chat" || typeof rec.at !== "string" || typeof rec.who !== "string" || typeof rec.text !== "string" || typeof rec.board !== "string" || typeof rec.folder !== "string" || typeof rec.sig !== "string") return false;
  if (!where.folder || rec.folder !== where.folder || rec.board !== where.board) return false;
  return same(rec.sig, signReply({ at: rec.at, who: rec.who, text: rec.text, board: rec.board, folder: rec.folder }, secret));
}

/**
 * The digest of a message of mine as a reaction sees it (its time, clock time, author and words): a reaction is signed over it, so a ✅ Go
 * approves that message and no other, the way an answer is signed over `askDigest` of its question. A message rewritten after the
 * reaction no longer has the digest the reaction was signed over, and the reaction stops counting.
 */
export function msgDigest(m: { at?: unknown; time?: unknown; who?: unknown; text?: unknown }): string {
  return createHash("sha256").update(JSON.stringify(["msg", m.at ?? null, m.time ?? null, m.who ?? null, m.text ?? null])).digest("hex");
}

/**
 * The signature of a reaction of the reader's (a drawer 👍, ✅ and the rest, or its removal): HMAC-SHA256 over its kind, folder, board, time,
 * author, the message it is on (its time and the digest of that message), the emoji and whether it is given or taken back. Its own first word
 * keeps it from standing for a chat line or an answer. The label and the excerpt a reader sees are not signed: they are taken from the
 * protocol and from the verified message at read time, never from the line.
 */
export function signReact(rec: { at: string; who: string; to: string; msg: string; emoji: string; on: boolean; board: string; folder: string }, secret = drawerSecret()): string {
  return createHmac("sha256", secret).update(JSON.stringify(["react", rec.folder, rec.board, rec.at, rec.who, rec.to, rec.msg, rec.emoji, rec.on])).digest("hex");
}

export interface ReactRec { at?: unknown; who?: unknown; kind?: unknown; to?: unknown; msg?: unknown; emoji?: unknown; on?: unknown; board?: unknown; folder?: unknown; sig?: unknown }

/** Whether a reaction record's signature matches everything it says and it sits in the folder and board it was signed for. */
export function verifyReact(rec: ReactRec, secret: string, where: { folder: string; board: string }): boolean {
  if (rec.kind !== "react" || typeof rec.at !== "string" || typeof rec.who !== "string" || typeof rec.to !== "string" || typeof rec.msg !== "string" || typeof rec.emoji !== "string" || typeof rec.on !== "boolean" || typeof rec.board !== "string" || typeof rec.folder !== "string" || typeof rec.sig !== "string") return false;
  if (!where.folder || rec.folder !== where.folder || rec.board !== where.board) return false;
  return same(rec.sig, signReact({ at: rec.at, who: rec.who, to: rec.to, msg: rec.msg, emoji: rec.emoji, on: rec.on, board: rec.board, folder: rec.folder }, secret));
}

/** The messages of mine a reaction on `to` can be on: not the user's, not a question card, not an answer or a reaction. */
export function reactTargets(rows: readonly any[], to: unknown): any[] {
  return rows.filter((m) => m && m.at === to && m.who !== "you" && m.kind !== "ask" && m.kind !== "react" && m.kind !== "answer");
}

/**
 * The message a reaction is on, when the reaction holds: its signature verifies where it sits, and every message of mine at its `to` still has
 * the digest it was signed over (two messages under one time with different words leave it on neither). Null otherwise.
 */
export function reactTarget(rows: readonly any[], rec: ReactRec, secret: string, where: { folder: string; board: string }): any | null {
  if (!verifyReact(rec, secret, where)) return null;
  const t = reactTargets(rows, rec.to);
  return t.length > 0 && t.every((m) => msgDigest(m) === rec.msg) ? t[0] : null;
}

/** Whether a reaction line is the first place its signature appears in the history: a signed line copied back in later counts nowhere. */
export function firstOfSig(rows: readonly any[], index: number): boolean {
  const sig = rows[index]?.sig;
  return typeof sig === "string" && rows.findIndex((r) => r?.kind === "react" && r.sig === sig) === index;
}

/**
 * The reactions in force in a history, keyed `<to> <emoji>`: among the lines that hold and are the first place of their signature, the one
 * with the latest signed time wins (a later line breaks a tie), so the file's order, which a process without the secret can change,
 * decides nothing. Each value carries the line, the message it is on and its index.
 */
export function reactionsInForce(rows: readonly any[], secret: string, where: { folder: string; board: string }): Map<string, { rec: any; target: any; index: number }> {
  const out = new Map<string, { rec: any; target: any; index: number }>();
  rows.forEach((r, index) => {
    if (r?.kind !== "react" || !firstOfSig(rows, index)) return;
    const target = reactTarget(rows, r, secret, where);
    if (!target) return;
    const key = `${r.to} ${r.emoji}`, was = out.get(key);
    if (!was || r.at >= was.rec.at) out.set(key, { rec: r, target, index });
  });
  return out;
}

export interface AnswerRec { at?: unknown; time?: unknown; board?: unknown; folder?: unknown; ask?: unknown; who?: unknown; kind?: unknown; id?: unknown; picks?: unknown; other?: unknown; text?: unknown; sig?: unknown }

/**
 * The signature of an answer to a question card: HMAC-SHA256 over its folder, board, time, author, id, the digest of the question it answered, picks, own words and text. A
 * different shape from a chat signature (which covers time, author and text), so one never stands for the other.
 */
export function signAnswer(rec: AnswerRec, secret = drawerSecret()): string {
  return createHmac("sha256", secret).update(JSON.stringify(["answer", rec.folder, rec.board, rec.at, rec.time, rec.who, rec.id, rec.ask, rec.picks ?? null, rec.other ?? null, rec.text])).digest("hex");
}

/** The digest of a question as the drawer draws it (id, header, words, options, whether it takes several picks): an answer is signed over it, so it answers that question and no other. */
export function askDigest(a: { id?: unknown; header?: unknown; question?: unknown; options?: unknown; multi?: unknown }): string {
  const opts = Array.isArray(a.options) ? a.options.map((o: any) => [o?.label ?? null, o?.description ?? null]) : null;
  return createHash("sha256").update(JSON.stringify([a.id ?? null, a.header ?? null, a.question ?? null, opts, !!a.multi])).digest("hex");
}

/** Whether a record is an answer of the reader's that carries a signature matching everything it says. */
export function verifyAnswer(rec: AnswerRec, secret: string): boolean {
  if (rec.kind !== "answer" || typeof rec.at !== "string" || typeof rec.time !== "string" || typeof rec.board !== "string" || typeof rec.folder !== "string" || typeof rec.ask !== "string" || typeof rec.who !== "string" || typeof rec.id !== "string" || typeof rec.text !== "string" || typeof rec.sig !== "string") return false;
  if (rec.picks !== undefined && !(Array.isArray(rec.picks) && rec.picks.every((x) => typeof x === "string"))) return false;
  if (rec.other !== undefined && typeof rec.other !== "string") return false;
  return same(rec.sig, signAnswer(rec, secret));
}

/** Whether a record of the reader's carries the signature its kind calls for: an answer's, or a chat message's. */
export function verifyRecord(rec: AnswerRec, secret: string, where: { folder: string; board: string }): boolean {
  return rec.kind === "answer" ? verifyAnswer(rec, secret) : verifyReply(rec, secret, where);
}
