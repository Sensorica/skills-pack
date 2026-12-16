# Framework Workflow

Framework-specific explanation with Context7 MCP integration for official documentation access. Covers framework patterns, best practices, comparative analysis, and migration guidance.

Each explanation is written on the CodeExplain niceboard (`Board.md`): what follows says what its pages hold about how this repository uses the framework, never a terminal answer.

## Usage

```
CodeExplain [framework-topic] [--level basic|intermediate|advanced] [--context framework-name] [--compare framework-b]
```

## Capabilities

### Framework Patterns
- Official patterns and conventions as documented by the framework
- Idiomatic usage vs common anti-patterns
- State management approaches and recommendations
- Routing, data fetching, and rendering strategies
- Plugin/middleware architecture and extension points

### Best Practices
- Performance optimization techniques specific to the framework
- Testing strategies and recommended testing libraries
- Project structure conventions and file organization
- Configuration management and environment handling
- Deployment patterns and production considerations

### Comparative Analysis
- Feature-by-feature comparison between frameworks
- Performance characteristics and trade-offs
- Ecosystem maturity (libraries, tools, community)
- Learning curve and developer experience
- Use case alignment (when to choose which framework)

### Migration Guidance
- Step-by-step migration paths between frameworks
- Breaking changes and compatibility considerations
- Coexistence strategies during incremental migration
- Common pitfalls and their solutions
- Testing strategy during migration

## Behavioral Flow

### Phase 1: Identify
- Parse the request to identify the specific framework and topic
- Determine if this is a single-framework explanation or comparison
- Assess the user's current knowledge level
- Identify the specific aspect (patterns, best practices, migration, etc.)

### Phase 2: Research
- Query Context7 MCP for official documentation on the topic
- Retrieve framework-specific patterns, APIs, and examples
- Cross-reference with known best practices and common issues
- Identify version-specific considerations (breaking changes, deprecated APIs)

### Phase 3: Explain
Structure based on request type:

**Single Framework Topic:**
1. **What**: What is this feature/pattern in [Framework]?
2. **Why**: Why does [Framework] do it this way?
3. **How**: How to implement it correctly
4. **Official Example**: From Context7 documentation
5. **Common Mistakes**: What most developers get wrong
6. **Advanced Usage**: Edge cases and optimization

**Framework Comparison:**
1. **Shared Goal**: What problem both frameworks solve
2. **Approach Differences**: How each framework approaches it
3. **Code Comparison**: Side-by-side examples
4. **Trade-off Analysis**: Benefits and costs of each approach
5. **Decision Criteria**: When to choose one over the other

**Migration Guide:**
1. **Assessment**: What needs to change
2. **Strategy**: Incremental vs big-bang migration
3. **Step-by-Step**: Ordered migration tasks
4. **Pitfalls**: Known issues and workarounds
5. **Validation**: How to verify the migration worked

### Phase 4: Illustrate
- Provide working code examples using official framework APIs
- Show before/after for migrations or pattern improvements
- Include configuration examples where relevant
- Add Mermaid diagrams for architectural patterns

### Phase 5: Validate
- Verify all code examples against current framework version
- Confirm API references match official documentation
- Check that recommendations align with framework team guidance
- Ensure version-specific caveats are noted

## MCP Integration

### Context7 MCP
Primary integration for framework documentation access:
- Retrieve official API documentation and examples
- Access framework-specific patterns and best practices
- Get version-specific information and migration guides
- Cross-reference community-vetted solutions

Usage pattern:
1. Resolve library ID: `resolve-library-id` with framework name
2. Query documentation: `query-docs` with specific topic
3. Extract relevant patterns, examples, and guidance
4. Synthesize into explanation with proper attribution

## Supported Frameworks

The workflow supports any framework accessible via Context7 MCP, including but not limited to:
- **Frontend**: React, Vue, Svelte, Angular, Solid, Preact
- **Backend**: Express, Fastify, Hono, NestJS, Next.js, Nuxt, SvelteKit
- **ORMs**: Prisma, Drizzle, TypeORM, Sequelize
- **Testing**: Vitest, Jest, Playwright, Cypress
- **Build Tools**: Vite, esbuild, Webpack, Turbopack
- **CSS**: Tailwind, styled-components, CSS Modules
- **State Management**: Zustand, Jotai, Redux, Pinia, XState

## Personas

### Learning Guide (Primary)
- Explains framework concepts in terms of general programming knowledge
- Builds bridges from familiar frameworks to new ones
- Focuses on understanding "why" before "how"

### Technical Writer (Documentation mode)
- Produces reference-quality framework documentation
- Organizes information for quick lookup and navigation
- Includes all necessary context for standalone comprehension

### System Architect (Advanced/comparison)
- Evaluates frameworks against production requirements
- Discusses operational implications of framework choices
- Provides long-term maintenance and evolution perspective
