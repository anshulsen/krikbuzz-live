# Krikbuzz Live — Product, Design and Engineering Standards

These standards apply across the repository. Read them before changing code. They guide product decisions and implementation; they do not replace the competition contract in `PROJECT_BRIEF.md` or the detailed interaction guidance in `UI_UX_GUIDELINES.md`.

## Product vision

Krikbuzz Live is a mobile-first cricket information and live-match platform inspired by the information architecture and product philosophy of Cricbuzz. It should make trustworthy match information fast to find and comfortable to follow throughout a match.

Build an original Krikbuzz identity. Do not copy Cricbuzz branding, assets, wording, or exact layouts. Do not fabricate scores, statistics, players, match events, or AI answers. Use backend data and clearly label simulated or demo data.

## Frontend stack and boundaries

- Use the existing React, TypeScript, and Vite application in `apps/web`.
- Preserve the existing project architecture and package manager. Inspect package files before recommending a dependency or workspace change.
- Reuse components and design tokens. Prefer a small, coherent component system over duplicated markup or unnecessary dependencies.
- Keep frontend code focused on presentation and interaction. Use the existing backend contracts and actual API data; do not create a second source of truth in the UI.
- Apply React performance guidance where relevant. This project is Vite, not Next.js: ignore advice that requires Next.js APIs, Server Components, or Next-specific routing/runtime behavior.
- Do not change backend contracts, auth semantics, or WebSocket event shapes to simplify frontend work.

## Product design direction

The intended identity is a premium cricket broadcast: deep charcoal surfaces, restrained electric-lime accents, warm amber highlights, editorial typography, intentional whitespace, and a strong score hierarchy. Keep compact cricket details readable and let each visual choice support a real fan task.

Avoid generic AI-generated SaaS dashboard patterns, random gradients, excessive glassmorphism, decorative cards, meaningless motion, and decoration that competes with scores. Avoid turning every content group into an identical card. The palette is a direction, not permission to use lime or amber without purpose.

Make the live score and match status immediately legible. Give overs, runs, wickets, run rate, batter/bowler context, recent balls, and commentary a clear hierarchy. Use tabular numerals for changing score values where appropriate and keep layout stable as values update.

## Mobile-first responsive behavior

- Design for small phone screens first; do not shrink a desktop composition to fit mobile.
- Keep fast access to live scores. Use compact, one-hand-friendly bottom navigation on mobile and an appropriate desktop navigation pattern.
- Use comfortable touch targets and clear pressed, focus, disabled, and loading states.
- Keep scorecards and commentary readable. Make tables and charts adapt to narrow widths without losing meaning or forcing horizontal scrolling for core content.
- Compose tablet and desktop layouts intentionally, using available width to improve scanning and comparison rather than stretching mobile components.
- Check at least 360px, 390px, 768px, 1280px, and 1440px widths when a UI change warrants responsive verification.

## Accessibility, states, and motion

- Use semantic HTML, keyboard-operable controls, visible focus, labels for icon-only controls, and sufficient contrast.
- Respect `prefers-reduced-motion`. Prefer brief transform/opacity transitions over costly layout animation.
- Motion must explain a change or provide feedback: score updates, wickets, boundaries, selection, connection state, or navigation. Never delay access to new score information or obscure the ball feed.
- Provide appropriate loading, empty, error, offline/disconnected, reconnecting, and locked states. Never present stale data as live or an unavailable response as a verified answer.
- Announce meaningful live changes accessibly without flooding screen readers.

## Data and live-match integrity

- Render real persisted/API data. Clearly distinguish simulated demo scores from official match data.
- Preserve ball ordering and sequence behavior. Persisted ball events are authoritative; never reorder them for visual effect.
- Handle disconnected and reconnecting states honestly. Do not imply that a live feed is connected when it is not.
- AI commentary and Ask the Match must follow the backend grounding contract. Never invent facts, statistics, citations, or unsupported answers in UI copy or fallbacks.

## Design system and components

- Before building multiple screens, define or extend a compact token system for color, typography, spacing, radii, elevation, and motion.
- Use semantic token names and a clear primitive → semantic → component hierarchy. Avoid scattered raw color values and duplicate component styles.
- Keep component APIs cohesive. Extract a component when it has a reusable role or improves clarity; avoid abstraction for its own sake.
- Adapt third-party components to Krikbuzz tokens and interaction requirements. Inspect licensing, installation instructions, accessibility, bundle cost, and maintenance before adding a library. Do not install a reference-library component just because it is available.

## Working process

1. Inspect the current code, package configuration, API contracts, and relevant project documents before proposing changes. Treat documentation as context and verify it against the repository.
2. For applicable design or React tasks, read the relevant installed skill in `.agents/skills/` first. Use `web-design-guidelines` by reading its bundled `references/command.md` before performing a UI review; do not fetch a replacement ruleset from the network. Filter Next.js-only guidance for this Vite application.
3. Before substantial UI work, present a short implementation plan. Establish a brief-specific visual concept and tokens before writing page code; check that the design is grounded in cricket rather than generic defaults.
4. Preserve working architecture and contracts. Explain and justify any proposed structural or dependency change before making it.
5. Inspect the rendered result in a browser before calling a page complete. Check mobile, tablet, and desktop layouts and exercise the primary interactions, keyboard navigation, loading/failure states, and reduced-motion behavior where relevant.
6. Report exactly what was inspected and tested. Do not claim browser review, viewport coverage, tests, or completion that did not happen.

## Backend and security constraints

- Preserve the established Node.js, Express 5, TypeScript, Prisma 6.19.3, PostgreSQL/Supabase, Zod, and `ws` decisions unless a concrete reason to change them is established.
- Keep secrets and connection strings out of source control and logs. Never request or expose the user's actual `.env` values.
- Preserve required HTTP paths, request/response shapes, role enforcement, and WebSocket contracts from `PROJECT_BRIEF.md`.
- Persist ball events before broadcasting them; preserve match-scoped increasing sequence numbers and gap-free ordered reconnect replay.
- Enforce authorization and validation on the server. Use database constraints/transactions for operations that must be atomic.
- Keep AI processing non-blocking where required and grounded in stored match data. Do not let AI delay scoring or ball broadcast.
- Never run destructive migrations, reset the database, or alter remote project settings without explicit task scope.

## Repository and delivery discipline

- The root npm workspace and `apps/web` package are authoritative for current scripts and dependencies; inspect them rather than relying on stale setup notes.
- Do not add, delete, or reorganize files outside the requested scope. Do not commit or push unless explicitly requested.
- Keep documentation aligned with implemented behavior and distinguish implemented, tested, and planned features.
- Run only checks relevant to the task and report their actual results.
