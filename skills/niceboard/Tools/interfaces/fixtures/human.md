---
template: interfaces
architecture: fixtures/architecture.md
---

# Interfaces: human view

```board-files
- path: ui/policy.schema.json
  lang: json
  interface: I1
  test: ui/src/lib/server/policy.test.ts
  code: |
    {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "title": "Policy",
      "type": "object",
      "required": ["version", "routes"],
      "properties": {
        "version": { "const": 1 },
        "routes": {
          "type": "array",
          "minItems": 1,
          "items": {
            "type": "object",
            "required": ["path"],
            "properties": {
              "path": { "type": "string", "pattern": "^/", "description": "where the route answers" },
              "methods": { "type": "array", "items": { "enum": ["GET", "POST"] } }
            }
          }
        }
      }
    }
- path: ui/policy.yaml
  lang: yaml
  interface: I1
  test: ui/src/lib/server/policy.test.ts
  code: |
    version: 1
    subjects:
      operator: { from: loopback }
    routes:
      - path: /notify
        methods: [POST]
        allow: [operator]
- path: ui/src/lib/server/enforce.ts
  lang: typescript
  interface: I2
  test: ui/src/lib/server/enforce.test.ts
  human: |
    Takes the request and its subject; **refuses** an undeclared route with 403.

    | Option | Path |
    | --- | --- |
    | `a` | `ui/src/lib/server/enforce.ts` |
  code: |
    export function enforce(event: RequestEvent): Response | null {
      return null
    }
- path: ui/src/lib/server/raw.ts
  lang: typescript
  interface: I2
  test: ui/src/lib/server/raw.test.ts
  code: |
    export const raw = 1
```
