---
template: architecture
requirements: requirements.md
---

# Architecture: a *sample* service

Hero prose.

## Components

```board-components
- id: user
  name: User
  level: system
  kind: person
  does: Uses the app.
- id: app
  name: The app
  level: system
  kind: service
  satisfies: [R1]
- id: web
  name: Web server
  level: container
  parent: app
  kind: service
  tech: SvelteKit
  does: Serves every request.
  satisfies: [R1, R2]
- id: db
  name: Database
  level: container
  parent: app
  kind: store
- id: guard
  name: Guard
  level: component
  parent: web
  kind: module
  code: ["ui/src/hooks.server.ts:1-3"]
```

```board-relations
- from: user
  to: web
  says: browses
  via: HTTPS
- from: web
  to: db
  says: reads
- from: guard
  to: db
  says: checks
```

```board-interfaces
- id: I1
  component: web
  kind: function
  lang: typescript
  signature: |
    serve(req: Request): Response
  contract: "Answers every request."
  satisfies: [R1]
```

## Decisions

```board-adrs
- id: AD1
  title: Pick a store
  options:
    - pick: Postgres
      effect: A server to run.
    - pick: SQLite
      effect: A file next to the app.
  lean: 1
  satisfies: [R2]
  touches: [db]
```
