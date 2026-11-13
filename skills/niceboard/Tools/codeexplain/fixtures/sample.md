---
template: codeexplain
sha: SHA
concepts: [request handling, persistence]
---

# How a note is saved

A note goes from the form to the store in three hops.

## Structure

```board-components
- id: user
  name: Writer
  level: system
  kind: person
  does: Writes a note.
- id: app
  name: Notes app
  level: system
  kind: service
- id: ui
  name: Web UI
  level: container
  parent: app
  kind: ui
  code: ["ui/app.ts:1-4"]
- id: api
  name: API server
  level: container
  parent: app
  kind: service
  code: ["src/server.ts:3-8"]
- id: handler
  name: Handler
  level: component
  parent: api
  kind: module
  code: ["src/server.ts:3-8"]
- id: store
  name: Store
  level: component
  parent: api
  kind: store
  code: ["src/store.ts:1-6"]
```

```board-relations
- from: user
  to: ui
  says: writes in
- from: ui
  to: api
  says: posts to
- from: handler
  to: store
  says: saves through
```

```board-pages
- id: saving
  title: Saving a note
  covers: [api, handler]
  concepts: [request handling]
  body: |
    The handler trims the body and refuses an empty note (`src/server.ts:4-5`), then hands the text to the store (`src/server.ts:6`).
- id: storage
  title: The store
  covers: [store]
  concepts: [persistence]
  body: |
    The store is an array in memory: `save` appends and returns the new length as the id (`src/store.ts:3-6`).
```

```board-traces
- id: send
  title: What happens when a note is sent
  question: Follow one note from the form to the store.
  steps:
    - at: ui/app.ts:1-4
      note: The UI posts the text to /api.
    - at: src/server.ts:3-8
      note: The server handles the request.
      steps:
        - at: src/server.ts:4-5
          note: An empty note stops here.
        - at: src/server.ts:6
          note: The text goes to the store.
          component: store
  checks:
    - q: What does the server answer for an empty note?
      options: ["an error", "empty", "saved 0"]
      answer: 1
      why: The handler returns the word empty before the store is called.
      after: "2.1"
```
