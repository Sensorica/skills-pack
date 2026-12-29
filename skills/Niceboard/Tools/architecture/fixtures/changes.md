---
template: architecture
---

# Architecture: what a design changes

One component of each status, arrows that change, and threads with answers.

## Components

```board-components
- id: user
  name: User
  level: system
  kind: person
- id: app
  name: The app
  level: system
  kind: service
- id: web
  name: Web server
  level: container
  parent: app
  kind: service
  does: Serves every request.
  change: modified
- id: cache
  name: Query cache
  level: container
  parent: app
  kind: store
  does: Keeps answers between requests.
  change: new
- id: legacy
  name: Old poller
  level: container
  parent: app
  kind: module
  does: Polled the server every second.
  change: removed
- id: db
  name: Database
  level: container
  parent: app
  kind: store
  change: existing
```

```board-relations
- from: user
  to: web
  says: browses
- from: web
  to: cache
  says: reads through
  change: new
- from: legacy
  to: db
  says: polls
  change: removed
- from: web
  to: db
  says: reads
```

```board-interfaces
- id: I1
  component: cache
  kind: function
  lang: typescript
  signature: |
    get(key: string): Answer | undefined
```

## Decisions

```board-adrs
- id: AD1
  title: Where the cache lives
  options:
    - pick: in the browser
    - pick: on the server
  lean: 0
  touches: [cache]
```

```board-threads
- on: adr:AD1
  to: why not the server
  text: The server would hold every reader's answers; the browser keeps them per reader.
- on: c:cache
  to: how big
  text: One entry per query key, dropped after five minutes.
```
