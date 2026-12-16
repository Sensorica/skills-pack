---
template: architecture
phases: today, U1, U2
---

# Architecture: a design in phases

Each step of the design brings its own boxes, arrows and interfaces.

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
  phase: U2
- id: cache
  name: Query cache
  level: container
  parent: app
  kind: store
  does: Keeps answers between requests.
  phase: U1
- id: legacy
  name: Old poller
  level: container
  parent: app
  kind: module
  does: Polled the server every second.
  change: removed
  phase: U2
- id: db
  name: Database
  level: container
  parent: app
  kind: store
```

```board-relations
- from: user
  to: web
  says: browses
- from: web
  to: cache
  says: reads through
- from: legacy
  to: db
  says: polls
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
  phase: U1
- id: I2
  component: cache
  kind: function
  lang: typescript
  signature: |
    evict(key: string): void
  phase: U2
```
