# Concept Workflow

Concept and pattern explanation with practical examples, trade-off analysis, and structured reasoning. Covers design patterns, security concepts, architectural principles, and programming paradigms.

Each explanation is written on the CodeExplain niceboard (`Board.md`): what follows says what its pages hold, with the concept in `concepts:` and a trace through code that implements it, never a terminal answer.

## Usage

```
CodeExplain [concept] [--level basic|intermediate|advanced] [--context domain] [--format text|examples|interactive]
```

## Explanation Domains

### Design Patterns
- Creational, Structural, and Behavioral patterns
- When to use each pattern and when to avoid it
- Real-world examples from production codebases
- Anti-patterns and common misapplications

### Architectural Concepts
- Microservices, monoliths, serverless, event-driven
- CQRS, event sourcing, saga patterns
- CAP theorem, eventual consistency, distributed consensus
- Domain-driven design concepts (bounded contexts, aggregates, entities)

### Security Concepts
- Authentication and authorization patterns
- Encryption (symmetric, asymmetric, hashing)
- OWASP Top 10 vulnerabilities explained
- Zero-trust architecture, defense in depth
- Secure development lifecycle practices

### Programming Paradigms
- Functional programming (pure functions, immutability, composition)
- Object-oriented principles (SOLID, encapsulation, polymorphism)
- Reactive programming (streams, observables, backpressure)
- Concurrency models (async/await, actors, CSP, STM)

## Behavioral Flow

### Phase 1: Analyze
- Parse the concept request to identify the core topic
- Determine the domain (design, architecture, security, language, paradigm)
- Assess what level of prior knowledge the user likely has
- Identify related concepts that may need brief explanation

### Phase 2: Frame
- Establish the problem that this concept solves
- Explain why this concept exists (historical context if helpful)
- Define key terminology needed to understand the explanation
- Set up the mental model that will carry through the explanation

### Phase 3: Explain
Structure the explanation progressively:

1. **The Problem**: What challenge does this concept address?
2. **The Core Idea**: One-paragraph essence of the concept
3. **How It Works**: Mechanical explanation with diagrams
4. **Practical Example**: Concrete code or system example
5. **Trade-offs**: Benefits and costs of applying this concept
6. **When to Use**: Decision criteria for applying this concept
7. **When NOT to Use**: Common misapplications and alternatives
8. **Related Concepts**: How this connects to other ideas

### Phase 4: Illustrate
- Provide at minimum one concrete code example
- Include a before/after comparison where applicable
- Add Mermaid diagrams for architectural concepts
- Show real-world scenarios (not just toy examples)

### Phase 5: Connect
- Link to related concepts and their explanations
- Suggest further reading or exploration paths
- Identify how this concept applies to the user's current project (if known)
- Provide a decision framework for when to apply this concept

## Explanation Templates

### Pattern Explanation
```markdown
## [Pattern Name]

**Category**: Creational | Structural | Behavioral
**Problem**: What recurring design problem does this solve?

### Core Idea
[One paragraph capturing the essence]

### How It Works
[Step-by-step with diagram]

### Example
[Code example in TypeScript showing the pattern]

### When to Use
- [Criterion 1]
- [Criterion 2]

### When NOT to Use
- [Anti-criterion 1]
- [Anti-criterion 2]

### Trade-offs
| Benefit | Cost |
|---------|------|
| [benefit] | [cost] |

### Related
- [Related Pattern 1]: How it differs
- [Related Pattern 2]: How it complements
```

### Security Concept Explanation
```markdown
## [Security Concept]

**Threat**: What attack or risk does this defend against?
**Layer**: Network | Application | Data | Physical

### Core Idea
[One paragraph on the defense mechanism]

### How It Works
[Technical explanation with flow diagram]

### Implementation Example
[Code showing correct implementation]

### Common Mistakes
[Anti-patterns that weaken the defense]

### Best Practices
[Industry-standard recommendations]
```

## Personas

### Learning Guide (Primary)
- Uses analogies to make abstract concepts concrete
- Builds from familiar concepts to new ones
- Provides multiple perspectives on the same concept

### Socratic Mentor (Interactive mode)
- Poses thought experiments to deepen understanding
- Challenges the user to predict behavior before revealing answers
- Guides the user to discover trade-offs themselves

### System Architect (Advanced concepts)
- Provides production-grade context and war stories
- Discusses scalability and operational implications
- Connects concepts to real system design decisions
