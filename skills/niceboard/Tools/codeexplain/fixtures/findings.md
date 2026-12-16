```board-findings
- severity: high
  file: src/store.ts
  line: 5
  status: verified
  title: The id is the array's length, so it is reused once rows can be removed
  body: |
    `save` returns `rows.length` as the id (`src/store.ts:5`). Nothing removes a row today, but the first delete makes two notes share an id.
- severity: low
  file: src/server.ts
  line: 4
  status: plausible
  title: A body that is not a string throws before the empty check
  body: |
    `req.body.trim()` assumes a string; a JSON body would throw here instead of answering `empty`.
  revised: named the line the throw comes from
- severity: nit
  file: ui/app.ts
  line: 2
  title: The endpoint is spelled inline
  body: The `/api` path could live beside the server's route.
```
