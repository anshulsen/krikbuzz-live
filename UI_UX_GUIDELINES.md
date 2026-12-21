# Krikbuzz Live — UI/UX and Motion Guidelines

## 1. Product design objective

Krikbuzz Live must feel like a polished, modern cricket product that fans would keep open throughout a match.

**Do not build a generic admin dashboard.** The visual experience is a major product-quality and evaluation factor. UI, responsive behaviour, micro-interactions and motion must be considered from the beginning, not postponed until the end.

The experience should communicate:
- Live action and immediacy.
- Trustworthy, readable match information.
- Cricket energy without visual clutter.
- Fast access to score, commentary, predictions, leaderboard, chat and AI Q&A.
- Excellent usability on mobile first, then tablet and desktop.

## 2. User-provided reference library — preferred sources

The developer explicitly wants this reference ecosystem used as the preferred source of UI inspiration, components, charts and motion patterns for this and future projects.

### UI inspiration and component libraries
- https://www.affectui.com
- https://cult-ui.com
- https://boardui.com
- https://reactbits.dev
- https://animate-ui.com
- https://ui.aceternity.com

### Motion and transitions
- https://motion-primitives.com
- https://transitions.dev

### Discovery and visual references
- https://libraries.dev
- https://horizonx.so
- https://uiarc.dev
- https://bencho.dev

### Charts
- https://evilcharts.com

Use these sources actively when choosing patterns and components. Do not blindly install every library or force every reference into the product. Select components that fit the visual system, work with the current React/Vite/TypeScript stack, are maintainable, and do not hurt performance or accessibility. Check current installation instructions and licensing where relevant.

Also use:
- Tailwind CSS for styling.
- shadcn/ui as a practical accessible component foundation where appropriate.
- Motion (formerly Framer Motion) for purposeful interface animation where appropriate.

## 3. Recommended visual direction

Initial direction: **premium dark stadium-inspired live sports interface**.

Suggested palette (treat as starting design tokens, not rigid values):
- App background: deep charcoal / near-black.
- Elevated surfaces: slightly lighter charcoal.
- Primary text: warm white.
- Secondary text: cool muted grey.
- Live/action accent: vivid cricket green.
- Secondary accent: restrained electric lime or cyan.
- Wicket/error: clear red.
- Boundary/success: green.
- Warning: amber.

Avoid:
- Excessive glassmorphism.
- Too many gradients.
- Random accent colours.
- Tiny low-contrast score text.
- Overcrowded cards.
- Excessive glowing effects.
- Decorative animation that competes with the score.

Typography:
- Use a strong, highly legible sans-serif for interface text.
- Use tabular numerals for score and statistics so digits do not shift layout.
- Score, overs and run rate must have clear visual hierarchy.
- Keep labels concise and readable.

## 4. Information architecture

Primary product areas:
1. Match Centre — main live scoreboard and match context.
2. Ball-by-ball — chronological delivery feed with commentary.
3. Predictions — next-over runs bucket prediction and lock status.
4. Leaderboard — points and rankings.
5. Fan Chat — live match conversation.
6. Ask the Match — AI Q&A grounded in match data.

The main Match Centre should make the most important information visible immediately:
- Match status / LIVE indicator.
- Teams and innings.
- Runs, wickets and overs.
- Run rate.
- Current batter(s) and bowler where available.
- Recent balls / last over.
- Ball-by-ball feed.
- Entry points to predictions, leaderboard, chat and Ask the Match.

Do not invent real teams, players or statistics. For the demo match, clearly identify generated/demo data as simulated.

## 5. Required motion and interaction patterns

Animations should reinforce meaning and feedback. They must never delay or obscure score updates.

### Scoreboard
- Animate score digit changes with a short, smooth number transition.
- Keep score layout stable; avoid reflow when numbers change.
- Use tabular numerals.
- Make the live state visually clear without excessive pulsing.

### Ball feed
- New delivery enters smoothly.
- Show delivery result with concise visual treatment (runs, wicket, extra).
- Preserve chronological order.
- Avoid animating the entire feed on every update.

### Boundaries and wickets
- Four/six: brief celebratory accent, subtle highlight or controlled pulse.
- Wicket: distinct but restrained wicket treatment; do not make it confusing or excessively disruptive.
- Extras: clear labels for wide/no-ball/bye/leg-bye where applicable.
- Animation must be optional/reduced when the user prefers reduced motion.

### Live state and connection
- Live indicator may pulse gently.
- Show reconnecting/offline state clearly.
- When replaying missed balls after reconnect, communicate catch-up state if useful.
- Never imply live connection when disconnected.

### Predictions
- Clear selected state for `0-5`, `6-10`, `11+`.
- Show lock countdown/status before over begins.
- After lock, make controls visibly disabled.
- Animate selection and result feedback.
- Communicate points earned and leaderboard changes.

### Leaderboard
- Animate rank/points changes subtly.
- Keep names and ranks readable.
- Avoid large layout jumps.

### Chat
- New messages enter smoothly.
- Keep scrolling behaviour respectful: do not forcibly pull users away from older messages if they are reading history.
- Show sending, failure, moderation rejection and rate-limit states clearly.

### Ask the Match
- Clear chat-like question/answer presentation.
- Show loading/thinking state.
- Clearly distinguish unavailable-data responses.
- Do not use a typing animation that makes factual answers appear later than necessary.

### Navigation and controls
- Consistent hover, pressed, focus and disabled states.
- Short page/section transitions only where they help orientation.
- Keyboard focus must remain visible.
- Avoid motion on every single element.

## 6. Responsive design

Mobile-first is mandatory.

### Mobile
- Prioritise score and match status above the fold.
- Use compact navigation that remains easy to operate with one hand.
- Keep score digits large and readable.
- Stack secondary panels logically.
- Avoid horizontal scrolling for core content.
- Ensure prediction controls and chat input have comfortable touch targets.

### Tablet
- Use a two-column layout where useful (score/feed plus engagement panel).
- Preserve clear hierarchy.

### Desktop
- Use available width intentionally.
- A central match/feed column with a secondary engagement column can work well.
- Do not simply stretch mobile cards across the screen.

Test at minimum:
- 360px mobile width.
- 390px mobile width.
- 768px tablet width.
- 1280px desktop width.
- 1440px desktop width.

## 7. Accessibility and performance

- Use semantic HTML.
- Label icon-only buttons.
- Provide keyboard navigation and visible focus.
- Use sufficient text/background contrast.
- Announce meaningful score/live updates accessibly without flooding screen readers.
- Respect `prefers-reduced-motion`.
- Keep animations short and performant; prefer transform/opacity.
- Avoid animating expensive layout properties.
- Ensure animations do not delay rendering of new ball data.
- Loading, empty, error, offline, reconnecting and locked states must all be designed.

## 8. Component and design-system discipline

Before building multiple pages:
1. Define colour, spacing, radius, typography and shadow tokens.
2. Establish button, card, badge, tab, input and dialog styles.
3. Establish score typography and ball-result styles.
4. Establish motion durations/easing and reduced-motion behaviour.
5. Build a small set of reusable components.
6. Keep components consistent across screens.

Do not copy/paste large third-party components without understanding them. Adapt components to the product's design tokens and remove unnecessary code.

## 9. Suggested component inventory

- `MatchHeader`
- `LiveBadge`
- `Scoreboard`
- `TeamScore`
- `MatchMeta`
- `CurrentPlayers`
- `RunRate`
- `RecentBalls`
- `BallFeed`
- `BallEvent`
- `CommentaryLine`
- `PredictionPanel`
- `PredictionBucket`
- `PredictionLockStatus`
- `Leaderboard`
- `LeaderboardRow`
- `FanChat`
- `ChatMessage`
- `ChatComposer`
- `AskMatchPanel`
- `ConnectionStatus`
- `LoadingSkeleton`
- `EmptyState`
- `ErrorState`

Names are suggestions; keep the actual component architecture cohesive rather than creating components unnecessarily.

## 10. UI acceptance checklist

Before calling the UI complete:
- [ ] The application feels like a cricket product, not a generic dashboard.
- [ ] The live scoreboard is the strongest visual element.
- [ ] Score updates are immediately visible and do not wait for AI.
- [ ] Ball feed updates are ordered and visually understandable.
- [ ] Four/six/wicket/extra deliveries have clear visual treatment.
- [ ] Prediction lock and selection states are obvious.
- [ ] Leaderboard is readable on mobile.
- [ ] Chat has sending, rejected, rate-limited and disconnected states.
- [ ] Ask the Match has loading and unavailable-data states.
- [ ] Loading, empty, error and reconnecting states exist.
- [ ] Keyboard and screen-reader basics work.
- [ ] Reduced-motion preference is respected.
- [ ] No animation blocks or delays score updates.
- [ ] Layout is tested at the target viewport widths.
- [ ] Reference libraries are used thoughtfully and consistently.
