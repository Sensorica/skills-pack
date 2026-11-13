---
template: interfaces
architecture: fixtures/architecture.md
lifecycle: interfaces
---

# Interfaces: sample

The contracts the implementation starts from.

```board-files
- path: ui/policy.yaml
  lang: yaml
  interface: I1
  test: ui/src/lib/server/policy.test.ts
  status: accepted
  code: |
    version: 1
    routes:
      - path: /notify
        allow: [operator]
- path: ui/src/lib/server/enforce.ts
  lang: typescript
  interface: I2
  test: ui/src/lib/server/enforce.test.ts
  code: |
    export function enforce(event: RequestEvent): Response | null {
      if (!declared(event)) return new Response(null, { status: 403 })
      return null
    }
- path: ui/src/lib/server/log.ts
  lang: typescript
  satisfies: [R3]
  test: ui/src/lib/server/log.test.ts
  status: dropped
  code: |
    export function logRefusal(subject: string) {}
```

```board-threads
- on: "f:ui/src/lib/server/enforce.ts#R2"
  to: why 403
  text: A 403 says the route exists but is refused; 404 would hide it.
```
