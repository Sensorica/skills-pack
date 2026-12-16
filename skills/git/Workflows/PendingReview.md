# PendingReview Workflow

Build a review on the forge as a workspace rather than as an output: line comments accumulate on an unsubmitted review, get edited, refuted and retracted while nothing has shipped, and the user submits at the end.

`PRReview.md` renders a verdict once, to the session. This workflow is what runs when the review is going ONTO the pull request, when the review will take more than one sitting, when two sessions are reviewing together, or when the review is a work panel on our own PR. It is entered from `PRReview.md` Step 7 or invoked directly.

**`Reference/PRGuidelines.md` is the default guide.** A review body posted to a repository the disclosure covers opens with the AI disclosure blockquote; line comments inside a review do not, since the review's own body carries it. A free-form reply to someone in a thread is not a review body: it is a message the user speaks, so write it the way they would and leave the disclosure off.

---

## Ideal state

One pending review exists on the PR, owned by the user's account, and it carries its conclusion body. Every claim in it is anchored to a file and a line, cites what it read rather than what it recalls, and either ran the experiment it proposes or says plainly that it did not. Nothing has been submitted and nothing has been merged by a session.

---

## Platform

The pending-review model is a GitHub concept, and this pack is GitHub only.

---

## Step 1 - Find or create the pending review

There is **one pending review per author per PR**. A second create makes a competing review rather than adding to the first, and the competing one is easy not to notice, so always look before creating.

```bash
gh api graphql -f query='
query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){ pullRequest(number:$n){
  reviews(last:10){ nodes{ id state author{login}
    comments(first:100){ nodes{ id path line originalLine body updatedAt } } } } } } }' \
  -f o=OWNER -f r=REPO -F n=NUMBER
```

**A pending review found without a body is fixed the moment it is found, before anything else on that PR** (Step 4: replace it with one carrying the body and every comment). A body-less review made before the 2026-11-02 rule is still a missing body: on one PR the reviewer opened a morning review that evening, saw no body, and had to say so twice in one night. When a session starts on a repo's review queue, sweep every open PR for its owner's pending reviews and list each `bodylen=0` one on the board first.
The same sweep lists the owner's submitted reviews whose commit is no longer the head, with the count of commits since, and each gets a re-review that answers its earlier points first (`PRReview.md` Step 0c).

`gh pr view --json reviews` is not enough: it reports the review as `PENDING` and carries none of the comment bodies. Reading your own pending comments requires GraphQL.

No pending review yet:

```bash
gh api graphql -f query='mutation($p:ID!){ addPullRequestReview(input:{pullRequestId:$p}){ pullRequestReview{ id state } } }' -f p=PR_NODE_ID
```

---

## Step 2 - Write a comment

```bash
gh api graphql -f query='
mutation($r:ID!,$p:String!,$l:Int!,$b:String!){
  addPullRequestReviewThread(input:{pullRequestReviewId:$r, path:$p, line:$l, side:RIGHT, body:$b}){
    thread{ id comments(first:1){ nodes{ id } } } } }' \
  -f r=REVIEW_ID -f p=path/to/file.rs -F l=42 -f b="$(cat body.md)"
```

**A null thread is a failure, not a success.** For a line outside the file (or outside the diff), `addPullRequestReviewThread` can return `{"thread": null}` with no `errors` key and exit 0. Check `.thread.id` on every call, and after posting compare the pending comment count from Step 1 with what you sent. Measured once: a delegate anchored `blocks.rs:170` in a 96-line file, the script counted it posted, and only the read-back (7 against 8) caught it. When a delegate drafts the comments, print each anchored line of code beside the comment's first words before posting.

Use `subjectType: FILE` and omit `line` for a comment on a file as a whole. Write bodies from a file rather than inline, so a comment that needs editing has a local original to diff against.

**What a comment must do.** Name what it read and where. Cite `file.rs:line` for every claim about behaviour, from the source it read this session, never from recall. And **run the experiment it proposes, or say it did not**: a comment ending "worth checking whether X" hands the author our homework. Replacing "try dropping the priming call" with "I dropped it and it passes, 96.94s" is the difference between a suggestion and a finding.

---

## Step 3 - Edit a comment

This is the point of the whole workflow: a pending comment is editable, so a claim can be corrected, softened, reframed or withdrawn before the author ever sees it.

```bash
gh api graphql -f query='
mutation($id:ID!,$b:String!){ updatePullRequestReviewComment(input:{pullRequestReviewCommentId:$id, body:$b}){
  pullRequestReviewComment{ id body updatedAt } } }' \
  -f id=COMMENT_ID -f b="$(cat new-body.md)"
```

**Digest the target BEFORE mutating.** Fetch the body, write it to a file, digest that, then write. After the mutation the before-image no longer exists and a reconstructed digest locates a change without certifying it.

**Compare the readback.** The mutation returns the new body; assert it equals what was sent rather than trusting the exit code.

**When editing a body you did not write** (a peer's comment, or one the user wrote by hand), say so where the other party will see it. Under a covenant that means a `hold` before the write. the user's instruction settles whether you MAY write it; it says nothing about whether someone else is mid-edit on it.

---

## Step 4 - The conclusion body

**Every pending review carries its conclusion body, written before the review is created**. GitHub takes the body only at creation: `updatePullRequestReview` on a pending review whose body is empty returns `VALIDATION: Could not edit a review with a missing body` (measured on #239, #213, and another PR on 2026-11-02, where it left the reviewer pasting the body by hand). So the order is fixed: draft the body first, then create the review with it in the same call, `POST /repos/{owner}/{repo}/pulls/{n}/reviews` with `commit_id`, `body` and `comments` and no `event`, which leaves it PENDING (review 5746735245, 2026-11-02: body and line comment read back). A pending review that already exists without a body is replaced, not patched: save its comments to a file, delete it, and create the new one with the body and those comments. **Every comment the user kept goes into the new review, verbatim, even one the final pass finds settled:** say it is settled in the body or in a status line above the comment, never by dropping it. On one review the reviewer kept f1, f2 and f3; the replacement carried only f3 because f1 and f2 were settled by a dev merge, the reviewer submitted it, and the two had to follow in a second review. Worse, the board's drawer message only said f1 and f2 were « résolus »; it never said they would be left out, so nothing on the board showed the drop. **Any departure from the plan the reviewer sent (a comment dropped, merged, reworded beyond typos, or a verdict changed) is asked before posting, as an `ask` card on the board naming each affected finding and what would happen to it, never announced after or implied by a status word.**

The body is also kept in `.local/<domain>/pr{N}-review-body.md` (an existing `.local/` subfolder that fits it; when none does, ask the user which domain, never create an ad-hoc folder) and in the PR board's summary box, so the reviewer can read it before submitting. The summary box gets the body **without** the disclosure line: the board adds the repository's disclosure itself on export, so a body that carries it shows it twice in the copied answer (measured on one PR, 2026-11-02).

**The body is at most about 450 words.** It holds one paragraph, a checks table of at most six rows, the points to settle (one or two lines each under the sections below), a pointer to the line comments, and the decisions; every detail, every excerpt and every reproduction lives in the line comment it belongs to.
Count before posting (`wc -w`), and when the draft runs over, move detail into line comments rather than dropping a section.
Missed on 2026-11-15: a review body ran to 2260 words and was cut to 449.

Shape, which is `PRReview.md` Step 7 rearranged for a forge audience:

```markdown
> **AI-assisted analysis.** Drafted with an AI assistant, reviewed and posted by the account owner.

## Review of #{N} at {head sha}

{One paragraph: what was reviewed, on what terms, and what the review concluded.}

| Check | Result |
|---|---|
| {command actually run} | {numbers} |

Detail of each point: the {N} line comments.

### Blocking
1. **{claim}** {evidence, and what makes it blocking rather than a preference}

### Worth agreeing on, not blocking
4. **{claim}** {what would make it blocking}

### Documentation
{Verified against the tree, never assumed. Name the file and what is missing from it.}

### Decisions that are not ours
{Stated as decisions with a recommendation, never buried as questions.}
```

Every number in the table must be reproducible by the author without asking, and the heading names the SHA it was measured against: a verdict without its coordinates describes a state nobody can find.

---

## Step 5 - Before submit

1. **Re-read the whole pending set** with the Step 1 query and diff it against what you believe you wrote. On #239 a comment vanished between two reads with no mutation from either side and no head move, and it was never explained.
2. **Re-check the head SHA.** If it moved since the comments were written, every line anchor and every measurement is against a base that no longer exists.
3. **Audit for scope words** the user has ruled out for this PR. Grep the bodies rather than trusting memory.
4. **Hand over, do not submit.** the user submits and the user merges. A session does neither, whatever the review concluded.
5. **Whoever submits, the review ends on a status.** Approve or Request Changes as the verdict says; COMMENT only for a review with no verdict, never as a placeholder while a run finishes (`PRReview.md` Step 7).
6. **In the same pass as the submission, every earlier thread of the reviewer gets its outcome**: resolved when the review found it answered at the head, otherwise one short reply saying why it stays open, then the state read back (`PRReview.md` Step 6b).

---

## Mode: work panel on our own PR

Same mechanics, different intent. The pending comments are a todo list anchored to the lines they concern, which beats a checklist in a file because each item sits on the code it is about and moves with it.

Two differences. Comments are deleted as the work lands (`deletePullRequestReviewComment`) rather than accumulating, and the review is usually discarded at the end (`deletePullRequestReview`) rather than submitted. Say which of the two is happening before starting, or the panel quietly becomes a self-review nobody meant to publish.

---

## Mode: two sessions reviewing together


The only thing this workflow contributes is the resource name, so a hold is legible: `gh:pr/{N}/pending-comment/{comment id}`, and `gh:pr/{N}/review-body` for the conclusion file.
