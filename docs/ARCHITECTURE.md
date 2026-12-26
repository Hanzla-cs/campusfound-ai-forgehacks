# CampusFound architecture

One Next.js and TypeScript codebase serves a phone-first student app, a desktop-first campus desk and the API routes behind both. Supabase provides PostgreSQL, sign-in and private photo storage. Cohere provides the embeddings for matching. Vercel hosts the app.

```mermaid
flowchart LR
  S["Student app<br/>phone first"] --> API
  D["Campus desk<br/>desktop first"] --> API
  API["Next.js API routes<br/>session, origin and input checks"]
  API -->|"item details and photos,<br/>never proof"| M["Matching engine<br/>up to 3 suggestions"]
  M --> C["Cohere embed-v4.0"]
  API -->|"signed-in user"| DB[("PostgreSQL<br/>claims, approvals, passes,<br/>history, rules matching")]
  M -->|"suggestions only"| DB
  API --> F[("Private photo storage")]
```

- **PostgreSQL functions make every change.** Staff decide, and the functions enforce the rules. Claims, approvals, pickup passes and handovers change only through PostgreSQL functions. Each one takes the actor from the session, checks the role and the campus, and writes the change and its history entry in one transaction. Clients can't write to the tables.
- **Row-level security policies limit what can be read.** They are separate from the functions. They filter the rows a signed-in user can read directly, by role, campus and owner. They don't run approvals, passes or history. The functions don't rely on them and check role and campus themselves.
- **Campus separation** therefore has three checks: in the API routes, in the functions, and in the row-level security policies.
- **Matching is separate from ownership.** The engine gets descriptions, colors, places, times and photos of available items on the same campus. It never gets hidden details, claim proof or identities, and it returns at most three suggestions. It can't approve or release anything.
- **Three matching methods** are labeled on screen: `multimodal` (words and photos), `semantic` (words) and `rules_only` (no AI). If a student's photo should be compared with a desk photo and that fails, nothing is suggested. If no possible item has a desk photo, the rules can still take over.
- **The service role key** stays on the server and is used only by matching: to read the items and desk photos to compare, and to save suggestions.
- **Demo mode** (`NEXT_PUBLIC_CF_DEMO=1`) replaces the API with invented data in the browser. It uses simple rules, no live AI, no sign-in and no database.

Code: `src/app` holds pages and routes, `src/features` the screens, the recovery client and the matching engine, `src/lib` the server helpers, and `supabase/migrations` the database.

See also the [security model](SECURITY_MODEL.md), the [recovery workflow](RECOVERY_WORKFLOW.md) and the [recovery API](CORE_RECOVERY_API.md). No real student data is used, and no university endorses the project.
