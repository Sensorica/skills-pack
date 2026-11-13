---
template: architecture
requirements: fixtures/requirements.md
---

# Architecture: sample

## Components

```board-components
- id: app
  name: App
  level: system
  kind: service
- id: manifest
  name: Manifest
  level: container
  parent: app
  kind: store
- id: enforcer
  name: Enforcer
  level: container
  parent: app
  kind: module
```

```board-interfaces
- id: I1
  component: manifest
  kind: config
  lang: yaml
  signature: "routes: []"
  satisfies: [R1]
- id: I2
  component: enforcer
  kind: function
  lang: typescript
  signature: "enforce(e): Response | null"
  contract: Returns a 403 for an undeclared route.
  satisfies: [R2]
```
