// Who last edited a release's notes file, and when: the second stamp on a board.
// The time is the author date of the last git commit that touched the file (a rebase rewrites the committer date, never this one); the editor is
// that commit's author, named as the file's `maintainers` name them. Without git, or for a
// file git does not know yet or one edited since its last commit, the file's mtime stands in and the board says "uncommitted".

import { statSync } from 'node:fs';
import { basename, dirname } from 'node:path';

export type NotesEdit = { at: string; by?: string; uncommitted?: boolean };

/** Author -> display name: the GitHub login in a noreply email, else a login or name the file lists, else the raw author name. */
export function nameAuthor(name: string, email: string, maintainers: Record<string, string>): string {
  const byLogin = (login: string) => Object.entries(maintainers).find(([k]) => k.toLowerCase() === login.toLowerCase())?.[1];
  const noreply = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i.exec(email.trim());
  if (noreply) {
    const hit = byLogin(noreply[1]);
    if (hit) return hit;
  }
  const full = name.trim();
  const direct = byLogin(full) ?? Object.values(maintainers).find((v) => v.toLowerCase() === full.toLowerCase());
  if (direct) return direct;
  const first = full.split(/\s+/)[0];
  return Object.values(maintainers).find((v) => v.toLowerCase() === first.toLowerCase()) ?? full;
}

export function notesEdit(file: string, maintainers: Record<string, string>): NotesEdit {
  try {
    const r = Bun.spawnSync(['git', '-C', dirname(file), 'log', '-1', '--format=%aI%x1f%an%x1f%ae', '--', basename(file)], { stdout: 'pipe', stderr: 'pipe' });
    const out = r.exitCode === 0 ? r.stdout.toString().trim() : '';
    // edited since its last commit: that commit is not the last edit, so the file's own clock is
    const dirty = Bun.spawnSync(['git', '-C', dirname(file), 'status', '--porcelain', '--', basename(file)], { stdout: 'pipe', stderr: 'pipe' });
    if (out && !(dirty.exitCode === 0 && dirty.stdout.toString().trim())) {
      const [iso, name, email] = out.split('\x1f');
      return { at: new Date(iso).toISOString(), by: nameAuthor(name ?? '', email ?? '', maintainers) };
    }
  } catch {
    // no git on this machine: fall through to the file's own clock
  }
  return { at: statSync(file).mtime.toISOString(), uncommitted: true };
}
