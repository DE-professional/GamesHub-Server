# GamesHub Server: Project Context

Current state, decisions, and conventions for the GamesHub backend.
Last updated: November 24, 2026.

## What it is

Backend API for a Unity minigame platform (team project, software dev class).
Daily-reset minigames; the backend tracks user accounts and score history.
The CS department chair wants it hosted publicly, so it is being built for real
deployment, not just a class demo. Not shipping until mid-December 2026 at the earliest.

The developer is the only team member building the backend. Teammates run a local instance
for development and testing (setup in README.md) but don't add backend features.

## Current stack

- Node.js 24, Express 5.3, TypeScript 7, **ESM** (`"type": "module"`)
- Prisma **7.10.1, pinned exactly** (`prisma`, `@prisma/client`, `@prisma/adapter-mariadb`),
  `mariadb` driver 3.5.4, zod 4
- MySQL 8.4 in Docker (Docker Desktop on macOS)
- Server port 3900, configurable via `PORT`
- Git repo pushed to a remote; README setup instructions verified from a fresh clone after the Prisma 7 upgrade

## Documentation files

- `README.md` (repo): setup, day-to-day commands, troubleshooting, and the **API reference**
  (every endpoint's request, response, and error codes). Update it whenever an endpoint changes.
- `DEV_COMMANDS.md` (repo): shell helpers (`dbq`, `dbsh`, `reg`, `signin`, `loginas`, `me`,
  `signout`, `submit`, `myscores`, `board`, `puzzle`, `loadscores`, `unloadscores`, `tokhash`), date commands, an example session,
  Price Is Nice puzzle commands, score-history test data, database and Prisma commands. Verification procedures below use these helpers.
- `CLIENT_TODO.md` (Unity repo): client-side requirements that come from backend decisions and
  that the server can't enforce (UTC puzzle dates, win score ≥ 1, one attempt per day, ...).
  Add to it whenever a backend decision creates a client obligation.
- `docs/price-is-nice-puzzle.md` (repo): design spec for server-picked Price Is Nice puzzles
  (decisions 35–43), including the client side.
- `PROJECT_CONTEXT.md` (this file, Claude Project knowledge).

## Project structure

```text
docker/
  Dockerfile           FROM mysql:8.4, COPY --chmod=0644 mysql-init/ into /docker-entrypoint-initdb.d/
  mysql-init/01-grant-dev-privileges.sh   GRANT ALL ON *.* to MYSQL_USER (dev only, for Prisma's shadow DB)
docker-compose.yaml    service "db": build ./docker, port 3306:3306, named volume db-data
prisma.config.ts       Prisma CLI config: schema path, migrations path, seed command, datasource URL
prisma/
  schema.prisma        generator "prisma-client" → ../src/generated/prisma; datasource has no url
  migrations/          init (games), add_users (+ hand-added CHECK constraint),
                       add_email_verification_tokens, add_sessions, add_scores,
                       add_price_is_nice_puzzles, add_leaderboards
  seed.ts              idempotent upsert loop over a `games` list; imports `prisma` from src/db.js
src/
  index.ts             Express app and routes; mounts authRouter at /auth, GET /games/:slug,
                       POST /games/:slug/scores, GET /games/:slug/scores/me
  config.ts            loads .env if present, validates all env vars with zod, exports `config`
  cors.ts              CORS middleware (allowed origins from config, preflights, Vary: Origin)
  db.ts                single shared PrismaClient, built with the MariaDB adapter
  errors.ts            HttpError, notFound, errorHandler (also maps body-parser errors),
                       describeError, uniqueViolationIndex
  middleware.ts        requireJson (415 for non-JSON bodies)
  auth/
    password.ts        hashPassword / verifyPassword(hash, password) / passwordNeedsRehash
                       (argon2id settings live here)
    token.ts           issueToken(ttlMs) → { token, tokenHash, expiresAt }, hashToken; IssuedToken
    verification.ts    createVerificationToken, buildVerificationUrl, VERIFICATION_TOKEN_TTL_HOURS (24)
    sessions.ts        createSessionToken, SESSION_TTL_DAYS (30), authenticate(req, res),
                       authenticateOptional (guests allowed; leaderboards),
                       userResponse; SessionUser, AuthenticatedSession
    register.ts        POST /auth/register
    login.ts           POST /auth/login
    me.ts              GET /auth/me
    logout.ts          POST /auth/logout
    routes.ts          authRouter (requireJson on register and login)
  email/
    sender.ts          EmailMessage and EmailSender interface (transport only: send({ to, subject, text }))
    console-sender.ts  ConsoleEmailSender: prints the email instead of sending it (development only)
    index.ts           picks the implementation from EMAIL_TRANSPORT; exports the shared `emailSender`
    templates.ts       verificationEmail, registrationAttemptEmail
  games/
    slug.ts            parseSlug (400 invalid_slug); used by every games route
    lookup.ts          requireGame(slug) → { id, slug, name, currentFormulaVersion } or 404 game_not_found; used by every
                       games route
  scores/
    dates.ts           toUtcDateString / fromUtcDateString ("YYYY-MM-DD" ⇄ Date at midnight UTC),
                       openPuzzleDates (today + grace; shared by submit and puzzles), nextUtcDateString
    response.ts        scoreResponse (shared by submit and history)
    submit.ts          POST /games/:slug/scores
    history.ts         GET /games/:slug/scores/me (query parsing for limit/before, keyset pagination)
  leaderboards/
    routes.ts          GET /games/:slug/leaderboard/daily and /all-time (query parsing, optional auth)
    query.ts           raw SQL: dailyRanked / allTimeRanked ("ranked" subqueries), readPage,
                       readPlayerEntry, row validation and the entry response builder
  puzzles/
    routes.ts          GET /games/:slug/puzzle (only price-is-nice is served)
    price-is-nice.ts   getPriceIsNicePuzzles (find, or pick + store the missing rounds once per
                       date), prefetch, response builder, selection rules (NSFW, USD price,
                       screenshots), fixed demo app ids
    drawable.ts        nameIsDrawable / descriptionIsDrawable: scripts the client's fonts can draw
                       (decision 63); unit-tested in drawable.test.ts
    steam.ts           Steam client: fetchAppIds (GetAppList, paged), fetchAppDetails (appdetails,
                       cc=us), zod-validated, retries; SteamUnavailableError
  generated/prisma/    generated Prisma client (gitignored; run `npx prisma generate`)
.env / .env.example    MYSQL_ROOT_PASSWORD, MYSQL_DATABASE=GamesHub, MYSQL_USER=GamesHub,
                       MYSQL_PASSWORD, DATABASE_URL (mysql://...@127.0.0.1:3306/GamesHub), PORT=3900,
                       DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true (local Docker only, see Prisma 7 notes),
                       EMAIL_TRANSPORT=console, EMAIL_VERIFICATION_URL=http://localhost:3900/verify-email,
                       STEAM_API_KEY (optional; empty disables Price Is Nice puzzles),
                       CORS_ORIGINS (empty), CORS_ALLOW_LOCALHOST=false
README.md, DEV_COMMANDS.md, docs/price-is-nice-puzzle.md
```

npm scripts: `dev` (tsx watch src/index.ts), `typecheck` (tsc --noEmit), `db:seed` (prisma db seed),
`test` (`tsx --test "src/**/*.test.ts"`, Node's built-in test runner).

tsconfig: `module`/`moduleResolution` are `NodeNext` (deliberately not Prisma's suggested `bundler`:
NodeNext makes tsc enforce Node's real ESM rules, so code that type-checks also runs under Node
after compilation). `include`: `src`, `prisma`, `prisma.config.ts`. Top-level `await` works
(used in `login.ts`).

### Setup order (fresh clone)

`npm install` → copy `.env.example` to `.env` → `docker compose up -d --build` →
`npx prisma generate` → `npx prisma migrate dev` → `npm run db:seed` → `npm run dev`

After pulling: `npm install`, `npx prisma migrate dev`, `npx prisma generate`, `npm run db:seed`.

### Why the Docker setup looks the way it does

- A bind mount of `docker/mysql-init` failed on macOS (script appeared executable inside
  the container, then "bad interpreter: Permission denied"). Fixed by copying the script
  into a custom image with explicit 0644 permissions, so MySQL sources it instead of executing it.
- Init scripts and `MYSQL_*` variables only apply when the volume is first created;
  changes require `docker compose down -v` then `docker compose up -d --build`.
- `.gitattributes` forces LF endings on `*.sh`.

## Configuration

- **App (`src/config.ts`):** calls `process.loadEnvFile()`, ignoring only ENOENT (no `.env` in
  production). Variables already set in the shell take precedence over `.env`. Zod schema:
  - `DATABASE_URL`: `z.url({ protocol: /^mysql$/ })`
  - `PORT`: coerced int 1–65535, default 3900
  - `DB_ALLOW_PUBLIC_KEY_RETRIEVAL`: `z.stringbool()`, default false (never `z.coerce.boolean()`:
    it treats the string "false" as true)
  - `refine`: the flag may only be true when the DATABASE_URL host is `localhost`, `127.0.0.1`,
    or `[::1]`; otherwise the server refuses to start
  - `EMAIL_TRANSPORT`: `z.enum(["console"])`, **required, no default**. A default of `console`
    would let a misconfigured production server start and write verification emails (addresses,
    links) to its logs instead of delivering them. Step 4 adds the real transport's value.
    The server logs the active transport at startup.
  - `EMAIL_VERIFICATION_URL`: `z.url({ protocol: /^https?$/ })`, required. Base of the link in
    verification emails; the token is added as a query parameter by `buildVerificationUrl`.
    `refine`: must be `https` unless the host is local (an `http` link would send tokens unencrypted).
    The target path does not exist until step 4.
  - `STEAM_API_KEY`: optional (empty string counts as unset), `^[A-Za-z0-9]{16,64}$`. Used only to
    fetch Steam's app list for Price Is Nice; never sent to clients. Optional so teammates can run
    the server without a Steam key: when unset, the puzzle endpoint answers `503 puzzle_unavailable`.
    The server logs at startup whether Price Is Nice puzzles are enabled.
  - `PRICE_IS_NICE_FIXED_APP_IDS`: comma-separated, up to 3 distinct positive ints, default empty.
    For demos: round N of each newly picked date uses the Nth id instead of a random game (NSFW
    filter skipped; price/screenshot/name rules still apply). Rounds without an id are random; with
    three ids no key is needed. Stored rounds keep their game.
  - `CORS_ORIGINS`: comma-separated, default empty; each entry must equal its own `new URL(x).origin`
    (no path, trailing slash or uppercase) and be `https`, or `http` on a local host.
  - `CORS_ALLOW_LOCALHOST`: `z.stringbool()`, default false. `refine`: only with a local database,
    like `DB_ALLOW_PUBLIC_KEY_RETRIEVAL`.
  - Side effect: `prisma/seed.ts` imports `src/db.js`, which imports `config.ts`, so seeding
    needs the full app config, not just `DATABASE_URL`.
- **CLI (`prisma.config.ts`):** its own `loadEnvFile` guard plus Prisma's `env("DATABASE_URL")`.
  Deliberately does not import `src/config.ts`: the CLI needs only the database URL, and
  `prisma migrate deploy` should not require app secrets (token keys, email credentials) that
  `src/config.ts` will grow to validate.
- **db.ts:** parses `DATABASE_URL` with `new URL()` into adapter fields (host, port, user, password,
  database). Username and password go through `decodeURIComponent` (percent-encoded characters in
  generated passwords). One URL drives both the CLI and the app, so they cannot point at different databases.

## Database schema

Table collation is `utf8mb4_unicode_ci`: comparisons and unique indexes are case-insensitive
and accent-insensitive.

**Game** (`games`): `id` Int PK autoincrement, `slug` VarChar(64) unique, `name` VarChar(128),
`current_formula_version` Int UNSIGNED default 1 (added November 24, 2026, migration
`add_leaderboards`; decision 53). One row per kind of minigame. Slugs are permanent and are what
Unity uses. Seeded games: `minesweeper`, `blackjack`, `price-is-nice`, `runner`, `sudoku`, all at
formula version 1 except `price-is-nice` at 2 (three games a day, December 8, 2026; decision 62). The seed is the source of truth for names and versions (its `update` overwrites them).
Virtual relation field `scores Score[]`.

**User** (`users`):

| Column | Type | Notes |
|---|---|---|
| `id` | Int PK autoincrement | never exposed in responses |
| `email` | VarChar(254), unique | unique index is case-insensitive (`A@x.com` = `a@x.com`) |
| `password_hash` | VarChar(255) | argon2id encoded string |
| `display_name` | VarChar(16) | |
| `discriminator` | SmallInt | CHECK `BETWEEN 1000 AND 9999` (`users_discriminator_range`) |
| `email_verified_at` | DateTime(3), nullable | null = unverified |
| `created_at` | DateTime(3) | default now |
| `updated_at` | DateTime(3) | set by Prisma Client (`@updatedAt`), no DB default |

- Unique index on (`display_name`, `discriminator`). Because of the collation, `Dan#1234`,
  `DAN#1234`, and `Dán#1234` are the same tag (intended: blocks look-alike impersonation).
- The CHECK constraint is not expressible in `schema.prisma`; it was added by hand to the
  `add_users` migration SQL (created with `migrate dev --create-only`, edited, then applied).
  Verified that `migrate dev` leaves it alone and that `migrate reset` rebuilds it.
- Raw SQL inserts must set `updated_at` themselves.
- Virtual relation fields: `emailVerificationTokens`, `sessions`, `scores`.
- Not yet in the table, by design: password-change tracking (step 4, password reset) and
  failed-login counters (step 6).

**EmailVerificationToken** (`email_verification_tokens`), added November 2, 2026:

| Column | Type | Notes |
|---|---|---|
| `id` | Int PK autoincrement | |
| `user_id` | Int, FK → `users.id` | indexed; `ON DELETE CASCADE` |
| `token_hash` | Binary(32), unique | SHA-256 of the token |
| `expires_at` | DateTime(3) | 24 hours after creation |
| `created_at` | DateTime(3) | default now |

- Several tokens per user allowed (resend in step 4); tokens are deleted when used (no `used_at`).
- Created in the same Prisma nested write as the user (one transaction), so a user cannot end up
  without a token.

**Session** (`sessions`), added November 3, 2026 (migration `add_sessions`):

| Column | Type | Notes |
|---|---|---|
| `id` | Int PK autoincrement | |
| `user_id` | Int, FK → `users.id` | indexed; `ON DELETE CASCADE` |
| `token_hash` | Binary(32), unique | SHA-256 of the token |
| `expires_at` | DateTime(3) | 30 days after login, fixed |
| `created_at` | DateTime(3) | default now |

- Login deletes that user's expired sessions in the same transaction that creates the new one.
  Sessions of users who never log in again stay until a cleanup job exists (hardening step).

**Token design (both token tables):** 32 bytes from `crypto.randomBytes`, sent as unpadded base64url
(always 43 characters). Only the SHA-256 hash is stored, so a database leak yields no working
tokens or links. SHA-256, not argon2: 256 bits of entropy makes a slow hash pointless, and an
unsalted hash allows an indexed lookup (`WHERE token_hash = ?`). `BINARY`, not a string column:
the table collation is case-insensitive, so a base64url string column would treat `aB` and `Ab`
as equal. Shared code in `src/auth/token.ts`; each token type only supplies its lifetime.

**Score** (`scores`), added November 3, 2026 (migration `add_scores`):

| Column | Type | Notes |
|---|---|---|
| `id` | Int PK autoincrement | never exposed |
| `user_id` | Int, FK → `users.id` | `ON DELETE CASCADE` |
| `game_id` | Int, FK → `games.id` | `ON DELETE RESTRICT` (games are permanent) |
| `puzzle_date` | Date | UTC date of the puzzle, sent by the client |
| `score` | Int **UNSIGNED** | |
| `formula_version` | Int **UNSIGNED** | the API caps it at 65,535 (the schema says Int, not SmallInt) |
| `created_at` | DateTime(3) | submission time |

- Unique on (`user_id`, `game_id`, `puzzle_date`) = `scores_user_id_game_id_puzzle_date_key`:
  one submission per game per day. The same index serves per-user history queries (user first),
  so there is no separate `user_id` index. Verified with `EXPLAIN` (November 5, 2026): the history
  query uses it for both the filter and the order (`Backward index scan`, no filesort), given
  realistic data (see the score-history verification procedure).
- Unsigned columns (`@db.UnsignedInt`, `@db.UnsignedSmallInt`) instead of a CHECK constraint:
  they reject negatives and are expressible in `schema.prisma`, so no hand-edited migration SQL.
  Verified: inserting `-1` fails with "Out of range value".
- No `updated_at`: scores are never edited.
- Prisma represents `DATE` as a JS `Date` at midnight UTC. Verified that the MariaDB adapter stores
  and returns the date without a timezone shift.
- Leaderboard index `scores_game_id_formula_version_puzzle_date_score_created_at_idx` on
  (`game_id`, `formula_version`, `puzzle_date`, `score` DESC, `created_at`), added November 24, 2026
  (decision 59). When it was created, MySQL silently dropped the index it had made implicitly for the
  `game_id` foreign key (`scores_game_id_fkey`), because the new index starts with `game_id` and
  can serve the key. `prisma migrate diff` reports no drift.

**PriceIsNicePuzzle** (`price_is_nice_puzzles`), added November 17, 2026
(migration `add_price_is_nice_puzzles`); `round` added December 8, 2026 (migration
`price_is_nice_three_rounds`, decision 62):

| Column | Type | Notes |
|---|---|---|
| `id` | Int PK autoincrement | never exposed |
| `puzzle_date` | Date | unique with `round` (`price_is_nice_puzzles_puzzle_date_round_key`) |
| `round` | TinyInt UNSIGNED | 0–2, play order; rows from before December 8, 2026 became 0 |
| `steam_app_id` | Int UNSIGNED | unique with `puzzle_date` (`price_is_nice_puzzles_puzzle_date_steam_app_id_key`) |
| `name` | VarChar(255) | trimmed; games with longer names are skipped when picking |
| `short_description` | Text | HTML entities decoded |
| `price_cents` | Int UNSIGNED | US price at pick time, after any discount; > 0 |
| `price_formatted` | VarChar(32) | Steam's string, e.g. `$9.99` |
| `screenshots` | Json | array of 1–12 https URLs on Steam's CDN |
| `created_at` | DateTime(3) | when the game was picked |

- Three rows per date (one per round), written once and never edited (decision 40). The old
  unique index on `puzzle_date` alone was dropped after the new ones were created. No game FK: only Price Is Nice
  has server-picked puzzles; a second such game would get its own table or a `game_id` column.

## API so far

Full request/response/error reference for clients: README.md. Implementation notes:

- `POST /auth/register`, body `{ email, password, displayName }` → `202 { "status": "check_email" }`
  for both new and existing email (decisions 2, 9, 10 under Registration).
  `400 invalid_email` / `invalid_password` / `invalid_display_name` / `invalid_body`;
  `409 display_name_unavailable` (only when the email is not taken).
- `POST /auth/login`, body `{ email, password }` →
  `200 { token, expiresAt, user: { displayName, discriminator, emailVerified } }`,
  `Cache-Control: no-store`. `400 invalid_body`; `401 invalid_credentials` for both unknown email
  and wrong password.
- `GET /auth/me` (login required) → `200 { user }` (same `user` object as login).
- `POST /auth/logout` (login required) → `204`, deletes the current session (`deleteMany`, so a
  concurrent logout doesn't throw).
- `GET /games/:slug` → `{ slug, name }`; `400 invalid_slug` (`/^[a-z0-9-]{1,64}$/`), `404 game_not_found`.
- `POST /games/:slug/scores` (login required), body `{ puzzleDate, score, formulaVersion }` →
  `201 { score: { game, puzzleDate, score, formulaVersion, submittedAt } }`.
  Check order: 415 → 401 → `invalid_slug` → body fields (`invalid_puzzle_date`, `invalid_score`,
  `invalid_formula_version`, `invalid_body`) → `400 puzzle_date_closed` → `404 game_not_found` →
  `409 already_submitted` (from the unique violation, not a pre-check).
- `GET /games/:slug/scores/me` (login required), query `?limit=1..100` (default 30) and
  `?before=YYYY-MM-DD` (exclusive, optional) → `200 { scores: [scoreResponse...], nextBefore }`,
  newest puzzle date first, `Cache-Control: no-store`. `nextBefore` is the oldest `puzzleDate` on the
  page, or `null` when nothing older exists. Check order: 401 → `invalid_slug` → `invalid_limit` /
  `invalid_before` → `404 game_not_found`. Empty history is `200` with `[]` and `null`.
  Decisions 25–34.
- `GET /games/:slug/puzzle?puzzleDate=YYYY-MM-DD` (no login) →
  `200 { puzzle: { puzzleDate, steamAppId, name, shortDescription, price: { cents, formatted }, screenshots } }`,
  `Cache-Control: public, max-age=300`. Check order: `invalid_slug` → `invalid_puzzle_date` →
  `400 puzzle_date_closed` (same window as submit) → `404 game_not_found` → `404 puzzle_not_served`
  (any game but price-is-nice) → `503 puzzle_unavailable`. Decisions 35–43.
- Protected endpoints: `401 authentication_required` (no header) or `401 invalid_token`
  (malformed, unknown, or expired), always with `WWW-Authenticate: Bearer` (RFC 6750).
- Non-JSON body on a JSON endpoint → `415 unsupported_media_type` (`requireJson` middleware).
- Unknown route → 404 `route_not_found`; unexpected errors → 500 `internal_error` (logged)
- JSON bodies: `express.json({ limit: "16kb" })`, mounted globally before the routes. Largest planned
  body is registration (~3 KB worst case). A route cannot raise the limit while the parser is
  global; switch to per-route parsers if an endpoint ever needs more. Requests whose Content-Type
  is not JSON are not parsed, and in Express 5 `req.body` is then `undefined`.
- Body-parser errors are mapped by their `type` property (a `Map`, not an object literal) to:

  | body-parser `type` | Response |
  |---|---|
  | `entity.parse.failed` (bad JSON, or a top-level non-object/array) | 400 `invalid_json` |
  | `entity.too.large` | 413 `payload_too_large` |
  | `request.size.invalid` | 400 `invalid_body` |
  | `request.aborted` | 400 `request_aborted` |
  | `encoding.unsupported` | 415 `unsupported_encoding` |
  | `charset.unsupported` | 415 `unsupported_charset` |

  Unmapped types (`stream.*`) mean a server bug and stay logged 500s. Mapping matters for security:
  a JSON parse error carries the raw request body (`err.body`), so logging it would write passwords
  to the logs. Messages are fixed strings; body-parser's own messages quote the input.
- `app.listen` callback rethrows startup errors (Express 5 passes them, e.g. EADDRINUSE)

## Conventions

- Every error response: `{ "error": { "code": "...", "message": "..." } }`.
  Clients branch on `code`; `message` is human-readable and may change.
- Routes throw `HttpError(status, code, message)`; the error handler formats all errors.
  HttpErrors are not logged; everything else is logged and returned as a generic 500.
  The handler delegates to `next(err)` if `res.headersSent`.
- Validate input with zod `safeParse` before touching the database. Per-field error codes come
  from the first zod issue's path, via a `FIELD_ERRORS` map (register, score submit; `QUERY_ERRORS`
  in score history).
- Query parameters are always strings (or arrays, when repeated). Integers: `z.string()` with a
  digits-only regex, then `.transform(Number).pipe(z.int()...)`; never `z.coerce.number()` (accepts
  `""`, `" 5"`, `"1e1"`, `"0x10"`). A repeated parameter fails the string check (400). Unknown
  parameters are ignored (zod strips them). A validation issue that maps to no known parameter is
  a bug: throw a plain `Error` (logged 500), not a 400.
- Look up games with `requireGame(slug)` (`src/games/lookup.ts`) after `parseSlug`; don't query
  `prisma.game` in handlers.
- Integers from clients: `z.int()` (rejects decimals, numeric strings, and unsafe integers;
  `z.number()` would let MySQL silently round `1.5`).
- JSON-body routes get the `requireJson` middleware; handlers don't check Content-Type themselves.
- **Protected handlers start with `const { user } = await authenticate(req, res);`** (a function,
  not middleware: it returns a typed user without augmenting Express's global types, and needs no
  non-null assertions). `user.id` is for queries only; never put it in a response.
- Response objects come from shared builders: `userResponse` (auth), `scoreResponse` (scores).
  Build responses field by field; never `res.json(row)` (avoids leaking ids, password hashes).
- Dates without a time (puzzle dates) travel as `"YYYY-MM-DD"` UTC strings, converted only in
  `src/scores/dates.ts`. Never send a `DATE` column as a full timestamp: clients converting it to
  local time would show the previous day west of UTC. Points in time are ISO 8601 strings.
- Unique violations: insert first and map the P2002 with `uniqueViolationIndex(err)` (in
  `errors.ts`) by index name; don't check-then-insert (races).
- All environment access goes through `src/config.ts` (app) or `prisma.config.ts` (CLI);
  never read `process.env` elsewhere.
- Relative imports use `.js` extensions (`./db.js`), even in `.ts` files.
- Import the Prisma client only via `src/db.ts`; never construct another PrismaClient.
- Prisma calls that can fail inside handlers use
  ``.catch((err: unknown) => { throw new Error(`... failed: ${describeError(err)}`); })``,
  which keeps the result `const` and typed.
- Send email only via `emailSender` from `src/email/index.ts`. Email content (templates) is built
  outside the sender, so every implementation sends identical content.
- Bytes for Prisma `Bytes` fields are typed `Uint8Array<ArrayBuffer>`, never a bare `Buffer`
  (= `Buffer<ArrayBufferLike>`, which may be shared memory and is rejected by Prisma's types).
  If a Node API returns a loosely typed Buffer, copy it with `new Uint8Array(buf)`; don't cast.
  (`createHash().digest()` is already typed `Buffer<ArrayBuffer>`.)
- Errors from queries involving personal data are never logged raw; log via `describeError`
  (`src/errors.ts`), which gives only the Prisma code or error name. Prisma validation errors print
  query arguments (e.g. emails) and P2002 metadata quotes duplicate values.
- Emails never contain user-supplied text (display names, etc.). Registration can send email to an
  address the requester doesn't own, so anything they typed would reach a stranger's inbox
  (spam/phishing vector). Subjects and bodies are fixed text plus server-generated links.
- Never log request bodies or email addresses (the console email sender is the one development-only
  exception).
- Responses carrying a token, and responses with per-player data that changes (score history):
  `Cache-Control: no-store`.
- DB tables and columns are snake_case via `@@map` / `@map`; code uses camelCase.
- Seed scripts are idempotent (`upsert`).
- Migrations: create with `--create-only`, review the SQL, then apply. Never edit an applied migration;
  create a new one. Editing before it is applied is fine. Applied migrations are checksummed in
  `_prisma_migrations`.
- **Never use `prisma db push`**: it bypasses migration files and would skip hand-written SQL
  such as the discriminator CHECK constraint.
- Git: track `prisma/migrations/` (including `migration_lock.toml`), `schema.prisma`, `.env.example`;
  never track `src/generated/`, `.env`, `node_modules/`.
- Run commands from the project root.
- Test accounts use `@example.com` addresses; cleanup is `DELETE FROM users WHERE email LIKE '%@example.com'`
  (tokens, sessions, and scores cascade).

## Decisions made

- **Accounts:** email + password login with email verification and password reset.
  Public display name is Battle.net style, `Name#1234`: free display name plus a random
  4-digit discriminator (1000–9999), unique on the pair. Always display the full tag.
  Emails are private: never in API responses, leaderboards, or logs. (Exception: the
  development console email sender prints the recipient; production never logs addresses.)
- **Guests:** play without an account; scores stored only on the device. Guest scores are
  discarded when a guest registers. Unity should warn about this on the registration screen.
- **Unity:** one score-saving interface with local and API implementations (Strategy pattern).
- **Platforms:** WebGL is the primary target (itch.io is an option for hosting builds);
  downloadable builds possibly later. WebGL requires HTTPS and CORS on the API.
- **Hosting:** may get AWS resources from the department chair (not confirmed). Build portably:
  server packaged as a Docker image, all config via environment variables, email sending
  behind an interface (console output in development).
- **Prisma:** stay on 7.x, pinned exactly. Do not move to Prisma 8 until it supports MySQL.
- **Priority (November 3, 2026):** get a client-usable API to the team first (registration, login,
  score submission, score history), then return to step 4 and the release blockers. Anything
  deferred this way is listed under Release blockers.

### Registration (step 3), decided October 29, 2026

1. **Endpoint:** `POST /auth/register`, JSON body `{ email, password, displayName }`.
2. **Already-registered email:** the response is identical whether or not the email is in use,
   so the endpoint cannot be used to discover accounts. New address: verification email.
   Existing address: an email to its owner saying someone tried to register with it.
   - Consequence: the registration response cannot include the new tag (an existing address
     has no new tag to return). The client gets `displayName` and `discriminator`, as separate
     fields, at login. Login and password reset must use the same kind of generic responses,
     or the leak just moves there (login does: decision 11).
   - Consequence: registration sends email, so the email interface (with its console
     implementation) was built in step 3.
3. **Passwords:** 12–128 characters, length rules only, no composition rules (NIST discourages
   them). Breached-password checking is a candidate for the hardening step.
4. **Display names:** `^[A-Za-z0-9_]{3,16}$`. ASCII only: blocks look-alike characters, and avoids
   JS (UTF-16) vs MySQL character-count mismatches. Can be widened later; narrowing is hard.
5. **Hashing:** argon2id via the `argon2` npm package. Node 24.7+ has a built-in `crypto.argon2()`,
   but it returns only raw bytes; the package also handles salts, the encoded hash format,
   constant-time verification, and rehashing when settings change. Native dependency with
   prebuilt Linux binaries; confirm in the Docker build (step 7).
   - Parameters set explicitly in `src/auth/password.ts`: OWASP baseline (m=19 MiB, t=2, p=1), not
     the package default of 64 MiB, because concurrent hashes hold memory at the same time.
     Raising them later is safe: hashes encode their own parameters, and login rehashes old ones
     (verified). Hashing runs on libuv's thread pool (4 threads by default); revisit together
     with rate limiting.
   - The options object is `as const satisfies argon2.HashOptions`: `satisfies` makes a misspelled
     key a compile error (otherwise argon2 would silently ignore it and use its default).
     Measured ~21 ms per hash on the development Mac.
   - Passwords are NFKC-normalized inside `hashPassword` and `verifyPassword` (NIST SP 800-63B), so the
     same password typed on different devices/keyboards hashes the same. Done before any accounts
     exist; changing it later would break existing non-ASCII passwords.
   - `verifyPassword` does not catch: a malformed stored hash is a bug and should be a logged 500,
     not a "wrong password".
6. **Discriminators:** `crypto.randomInt(1000, 10000)` (unpredictable), try the insert, on a
   unique violation of the tag index retry with a new number, max 5 attempts, then
   `409 display_name_unavailable`. The database decides collisions, so concurrent
   registrations cannot get the same tag.
7. Normalize email (trim + lowercase) before validation and storage; the case-insensitive
   unique index is the safety net, not the main mechanism.
8. **Verification tokens are created at registration**; the verify endpoint is step 4.
9. **Timing must not reveal accounts either.** Both paths do the same expensive work: always hash
   the password, then attempt the insert; a unique violation on `email` is the existing-account
   path. The email is sent after the response is sent (not awaited), so delivery latency can't
   leak; send failures are logged without the recipient address.
10. **Route details:**
    - Content-Type other than JSON → `415 unsupported_media_type` (clearer than a validation error
      about a missing body; catches Unity's form-encoded default).
    - Validation errors are per field, from the first zod issue: `400 invalid_email`,
      `invalid_password`, `invalid_display_name`; anything else (body not an object) `400 invalid_body`.
    - Password length is counted in code points (`[...pw].length`), so an emoji is one character.
    - Success response: `202 { "status": "check_email" }` for both paths. 202 = accepted, outcome not
      reported, which is literally the case.
    - Before returning `409 display_name_unavailable`, check whether the email already exists; if so,
      take the existing-account path. Otherwise a nearly full display name plus an existing email
      could produce 409 or 202 depending on which index MySQL reports first (an enumeration leak).

### Login and sessions (step 5), decided and built November 3, 2026

11. **Login:** `POST /auth/login`. Unknown email and wrong password both give `401 invalid_credentials`.
    With no account, the handler still runs an argon2 verify against `DUMMY_HASH` (created at
    startup with top-level `await`, current settings), so both paths cost one verify.
    No length/format checks on login: the registration rules can't be matched by invalid input
    anyway, duplicating them would need syncing, and the 16 KB body limit bounds input size.
12. **Unverified accounts can log in** (for now). Reason: gating login on verification would pull
    all of step 4 into the critical path. Reversible: `email_verified_at` is recorded, so the gate is
    one check in the login handler. Consequence: address squatting stays possible; **must be decided
    before public hosting** (see Release blockers).
13. **Sessions:** opaque random tokens, hashed in `sessions`, sent as `Authorization: Bearer <token>`.
    Revocable (logout deletes the row), same pattern as verification tokens. JWTs rejected: they
    can't be revoked without a table anyway. Cookies rejected: third-party cookies in WebGL/itch.io.
14. **Fixed 30-day lifetime**, not sliding. Sliding expiry would write on every authenticated request
    (or need throttling logic); a monthly re-login is acceptable for a daily game. Can be added
    later with one column, no data loss.
15. **Rehash on login** when `passwordNeedsRehash`: conditional `updateMany` on
    (`id`, old `passwordHash`), so a concurrent password reset is never overwritten. A failed rehash
    is logged and doesn't fail the login.
16. **`authenticate`:** checks the header format (`/^Bearer [A-Za-z0-9_-]{43}$/i`, scheme
    case-insensitive) before any database lookup; missing header and invalid token have separate
    codes (debugging aid; the client handles both the same way).

### Scores, decided and built November 3, 2026

17. **Scores are client-reported** for the first version (answers the puzzle-generation question as
    option 1 for now): Unity generates each day's puzzle and computes the score. Scores are fakeable;
    accepted for a class build. Server-side checks can be added per game later.
18. **Score values:** every game's formula yields an integer; **higher is always better** (no
    per-game direction column). Time-based games convert completion time into a score.
    No formula produces negatives; scores are expected to stay below ~10,000. API sanity limit
    `MAX_SCORE` = 1,000,000 lives in code (policy; a DB limit would need a migration to change).
19. **One attempt per day per game, same puzzle for everyone, daily reset at midnight UTC.**
    The server enforces one *submission*; one *attempt* is the client's job (replaying offline and
    submitting the best run can't be prevented with client-reported scores).
20. **The client sends `puzzleDate`.** Accepted: today's UTC date, or yesterday's during a 1-hour
    grace period after midnight UTC (implemented as the UTC dates of *now* and *now − 1 h*), so a game
    started before midnight still counts. Tomorrow is always rejected.
21. **Losses are submitted with score 0** ("wall of shame"). Requirement on the client: a completed
    game must always score ≥ 1, or wins and losses become indistinguishable (in CLIENT_TODO.md). If a
    game can't guarantee it, add a `won` column.
22. **`formula_version`** on each score (client-sent, starts at 1, bump when a formula changes), so
    scores from different formulas are never compared. Leaderboards will filter by version; a
    per-game current version (column on `games`) can be added then. Until that column exists, only
    the client knows a game's current version, so history filtering is client-side (decision 31).
23. **Ties:** equal scores share a rank and the next rank is skipped (1, 2, 2, 4); within a tie,
    earlier `created_at` is listed first (display order only). No tiebreak data stored.
24. **Account deletion cascades to scores** (resolves the earlier open question). Keeping scores
    detached later would mean making `user_id` nullable: an ordinary migration.

### Score history, decided and built November 4, 2026 (verified November 5)

25. **Route: `GET /games/:slug/scores/me`**, login required. Sits next to `POST /games/:slug/scores`;
    `me` matches `/auth/me`. Plain `GET /games/:slug/scores` is left unused: unqualified it reads as
    "everyone's scores for this game." Leaderboards get their own path (`/games/:slug/leaderboard`).
26. **One game per request.** The unique index serves `WHERE user_id = ? AND game_id = ? ORDER BY
    puzzle_date DESC` directly. A cross-game history couldn't use it for ordering and would need a
    two-part cursor. A hub screen for all five games makes five requests until that's a real problem.
27. **Keyset pagination, not offset:** `?limit=` and `?before=` (exclusive), newest first. Offset
    pagination shifts rows when a score is added between page requests (duplicates), and reads and
    discards skipped rows. The handler fetches `limit + 1` rows to know whether an older page exists,
    without a COUNT query.
28. **`limit`:** 1–100, default 30 (`400 invalid_limit`). **`before`:** `z.iso.date()` (real calendar
    dates only) and not earlier than `1000-01-01`, the minimum of MySQL's `DATE`, so out-of-range
    dates never reach the driver (`400 invalid_before`).
29. **Response:** `{ scores, nextBefore }`; items from `scoreResponse`, so a score has the same shape
    as in the submit response (one C# class). `game` repeats on every item; accepted for consistency.
30. **Unknown slug → `404 game_not_found`**, not an empty list. Two queries (game, then scores): a
    single query filtering on `game: { slug }` can't tell "no such game" from "no scores yet".
31. **All formula versions are returned; the client shows only the current version** (decided
    November 5). Sorting by score across versions would compare scores from different formulas
    (decision 22). Older scores stay stored; a "show older versions" toggle needs no server change.
32. **The history screen loads every page, then sorts on the client** (date and score columns,
    ascending/descending; decided November 5). Pagination is kept anyway: responses stay bounded,
    the code already existed, and the played-today check (decision 33) needs only `limit=1`.
    Rejected: dropping pagination and returning the full history in one response.
33. **Played-today check:** one attempt per day is the client's job (decision 19), but a second device
    or cleared browser storage has no local record. Before starting a puzzle, the client requests
    `?limit=1` and compares the newest `puzzleDate` with today's UTC date.
34. **`Cache-Control: no-store`:** per-player data that changes on submit; a WebGL browser must not
    reuse a stale copy right after a submission.

### Price Is Nice puzzles, decided and built November 17, 2026

35. **The server picks Price Is Nice's game** and stores it per date; every player gets the stored
    pick. Reasons: a WebGL build can't call the Steam store API (it sends no CORS headers, verified),
    the Steam API key was shipped in the client, and client-side picking gave different players
    different games (each device cached its own copy of the app list, network failures shifted the
    seeded random walk, and non-US players got non-USD prices that were then rejected). With the
    pick stored, it needs no seed: `crypto.randomInt`.
36. **Picked on first request, once:** concurrent first requests share one in-process promise per
    date; across processes, the unique index decides (insert first, on P2002 read the winner's row,
    as for scores). **Look-ahead:** serving today's puzzle starts tomorrow's pick in the background,
    so the first player after midnight doesn't wait for Steam. Rejected: a scheduled midnight job
    (needs a scheduler in production; the look-ahead gets the same result).
37. **Route `GET /games/:slug/puzzle?puzzleDate=`**, generic so other games could get server puzzles
    later; today every slug but `price-is-nice` gets `404 puzzle_not_served`. No login (guests play).
    Same open-date window as score submission (`openPuzzleDates`, now shared in `scores/dates.ts`),
    so tomorrow's game can't be peeked. Past puzzles aren't served (none needed yet). Query parameter
    named `puzzleDate`, like the submit body; errors reuse `invalid_puzzle_date` / `puzzle_date_closed`.
38. **Selection rules:** requests use `cc=us&l=english`; a game needs `price_overview` with currency
    `USD` and `final > 0` (stored in cents, no string parsing), at least one screenshot (at most 12
    stored), and a name of at most 255 characters. NSFW filter: content descriptors 1, 3, 4, 5
    (4, "frequent nudity or sexual content", was missing in the Unity version), `required_age` ≥ 17
    (a number in practice; the Unity version compared it with strings, so it never matched), and the
    genres Nudity, Sexual Content, Erotic, Anime, Romance. Up to 60 random candidates per pick (Steam
    allows ~200 store requests per 5 minutes). The app list (all pages of `GetAppList`, games only)
    is cached in memory for 24 hours.
39. **Steam requests:** 20 s timeout; network errors, timeouts, 429 and 5xx retried 3 times with
    1 s / 2 s back-off; other 4xx not retried. Every response is zod-validated. Error messages never
    contain URLs (the app list URL carries the key).
40. **Price fixed at pick time**, including any discount at that moment; never refreshed, so the
    answer can't change during the day.
41. **Failures → `503 puzzle_unavailable`**, logged once per failed pick (not per request). After a
    failed pick, the same date answers 503 immediately for 60 s instead of asking Steam again.
42. **The response contains the answer** (the price). Accepted: consistent with client-reported
    scores (decision 17). `Cache-Control: public, max-age=300` (same for everyone, fixed once picked).
43. **Screenshots are Steam CDN URLs, not proxied:** the CDN sends `Access-Control-Allow-Origin: *`
    (verified November 17), so WebGL loads them directly. `shortDescription` has its HTML entities
    decoded server-side in one pass (`&amp;quot;` → `&quot;`, not `"`).

### CORS, decided and built November 17, 2026

44. **Hand-written middleware (`src/cors.ts`), not the `cors` package:** ~60 lines, the rules in one
    place, no dependency. Mounted first, before `express.json`, so preflights never reach body
    parsing or routes, and every response (errors included) carries the headers: the game must be
    able to read `error.code` from a cross-origin 4xx.
45. **Exact origins from `CORS_ORIGINS`**, no wildcards and no `*`. The allowed origin is echoed in
    `Access-Control-Allow-Origin`. Empty by default: the Editor and curl don't need CORS, and a
    deployment has to name its pages. Malformed entries stop the server at startup.
46. **`CORS_ALLOW_LOCALHOST` for development:** Unity's WebGL *Build and Run* serves from
    `http://localhost` on a port that changes every run, so exact origins can't cover it. The switch
    allows `http` on `localhost`, `127.0.0.1`, `[::1]` and any port, and is refused with a non-local
    database.
47. **Preflights** (`OPTIONS` with `Origin` and `Access-Control-Request-Method`) → `204` for every
    origin; only allowed ones get `Allow-Methods: GET, POST, PUT, DELETE`,
    `Allow-Headers: Authorization, Content-Type` and `Max-Age: 600`. An `OPTIONS` without those
    headers isn't a preflight and falls through to the routes (404).
48. **No `Access-Control-Allow-Credentials`:** the API uses bearer tokens, not cookies.
49. **`Vary: Origin` on every response:** the puzzle response is publicly cacheable (decision 42),
    and a shared cache must not serve one origin's copy (with its Allow-Origin) to another.
50. **Rejected origins are logged once each** (at most 100 distinct, quoted with `JSON.stringify`
    because the header is client-controlled). This is how to find itch.io's real game origin: open
    the game there and read the log.

### Leaderboards, decided and built November 24, 2026

51. **Two boards per game:** `GET /games/:slug/leaderboard/daily?puzzleDate=` and
    `GET /games/:slug/leaderboard/all-time`, under the path reserved in decision 25. No login needed.
    A cross-game board was not wanted.
52. **All-time ranks each player's best single day** (chosen over total points and average per day).
    If a player has the same best score on several days, the earliest submission counts (consistent
    with the tie order). The entry carries that day's `puzzleDate` and `submittedAt`.
53. **`games.current_formula_version`** (Int UNSIGNED, default 1), set in `prisma/seed.ts`. Both
    boards rank only that version (decision 22). Bumping it starts the game's boards empty for the new
    version; history still returns every version (decision 31). Unity and the seed must be bumped
    together (README, Games). Submission does not check the version against it.
54. **Losses (score 0) are on the boards** and rank last ("wall of shame", decision 21).
55. **Full boards, offset pagination:** `limit` 1–100 (default 50), `offset` 0–1,000,000, fetch
    `limit + 1` for `nextOffset` (`null` on the last page). Not keyset, unlike history (decision 27):
    a keyset cursor needs a unique tiebreaker, and the only unique ones are internal ids (never exposed)
    or the player tag (not in the index). Ranks need the whole board anyway (window function), so offset
    adds no cost. A new score while paging can shift an entry onto the next page; each player appears at
    most once per board, so the client drops entries whose tag it already shows.
56. **Ranking in raw SQL** (`prisma.$queryRaw` with `Prisma.sql` placeholders, never string
    concatenation): Prisma's query API has no window functions. `RANK() OVER (ORDER BY score DESC)`
    implements decision 23; rows are listed by `score DESC, created_at ASC, id ASC` (the id only makes
    the order total, so pages don't overlap while the board is unchanged). The page and `me` read the
    same "ranked" subquery, so a player's rank agrees in both. Column alias `player_rank`: `rank` is
    reserved in MySQL 8.
57. **`me`:** with no `Authorization` header the caller is a guest and `me` is `null`. A header that
    is present must be valid (`authenticateOptional`, `src/auth/sessions.ts`), otherwise `401`, so a
    client with an expired token learns to log in again instead of silently getting the guest view.
    `me` is also `null` for a logged-in player with no score on the board.
58. **Daily `puzzleDate`:** required; any date from `1000-01-01` (MySQL `DATE` minimum) up to today's
    UTC date. Past boards are harmless. A future date gets `400 puzzle_date_in_future` (a client bug:
    no scores can exist). Format errors reuse `invalid_puzzle_date`.
59. **One index serves both boards:** (`game_id`, `formula_version`, `puzzle_date`, `score` DESC,
    `created_at`). Daily is an index lookup on all three prefix columns; all-time reads the
    (`game_id`, `formula_version`) range, which is every current-version score of the game, and
    sorts it per player. Measured with 500 players × 60 days × 5 games: daily ~3 ms, all-time ~32 ms
    (22,500 rows). If all-time gets slow, keep a per-player best-score table updated on submit.
60. **Raw query result types** (MariaDB adapter, 7.10.1, measured): `INT UNSIGNED` and `BIGINT`
    columns (`score`, `RANK()`) arrive as `bigint`, unlike Prisma's typed queries, which give `number`;
    `DATE` arrives as a `Date` at midnight UTC. Rows are checked with zod and converted with `Number()`
    (values are far below 2^53); an unexpected shape is a logged 500. Re-check after a Prisma upgrade.
61. **`Cache-Control: no-store`:** boards change with every submission, and `me` is per-player.

### Price Is Nice: three games a day, decided and built December 8, 2026

62. **Three games per day, shared guesses.** The Unity client now plays three Steam games in a row
    with three wrong guesses shared across them, and keeps partial credit for games solved. The
    server stores one row per round (`round` 0–2; unique on (`puzzle_date`, `round`) and on
    (`puzzle_date`, `steam_app_id`), so a day never repeats a game) and answers with `puzzles`, the
    three games in play order.
    - **`puzzle` kept** (= `puzzles[0]`) so builds released before this keep working with one game.
      Remove it once those builds are gone.
    - **Only missing rounds are picked.** The migration made existing rows round 0, so a date that
      was already played keeps its game as game 1.
    - **Picking:** up to 60 candidates per game needed, 4 `appdetails` requests at a time. All or
      nothing per request: a partial day is never served (`503`), but the games found are stored
      so the next attempt only needs the rest. The missing rounds are inserted in one transaction;
      on P2002 the date is re-read and only what's still missing is picked (at most 3 attempts).
    - **Formula version 2** on the client (`5000 × solved/3 × (1 + guessesLeft/3) × 90/(90 + s)`,
      still at most 10,000); `price-is-nice` is seeded at `current_formula_version` 2, so the
      boards show only version-2 scores. Submission needed no change.
    - **Demo app ids:** `PRICE_IS_NICE_FIXED_APP_IDS` (up to three) fixes rounds in order.
    - **Release order:** the server goes first; the new client can't load a day from a server that
      sends only `puzzle`. Re-run the seed when the new client ships, not before, or version-1
      scores from the old client stop showing on the boards in the meantime.

63. **Skip games the client can't draw** (December 8, 2026). The client has no CJK or other
    non-Latin/Greek/Cyrillic fonts (5–10 MB per language in the WebGL download, decided against), so
    the server filters instead (`src/puzzles/drawable.ts`): a name must have only Latin, Greek or
    Cyrillic letters, no fullwidth/halfwidth forms and no color emoji; a short description needs at
    least 95% of its letters in those scripts. Color emoji means `\p{Emoji_Presentation}` or U+FE0F,
    not `\p{Extended_Pictographic}` (that matches ★ ♥ ✓ ™, which the fonts draw). Applies to new
    picks, fixed demo games included; stored rows are kept. Rejects ~5% of otherwise-valid
    candidates. Unit tests: `npm test` (`node:test` via tsx, `src/**/*.test.ts`).

### Unique violations (P2002) with the MariaDB adapter (measured on 7.10.1)

- Unique violations are `PrismaClientKnownRequestError` with code `P2002`; `meta.target` is absent.
- The index name is at `meta.driverAdapterError.cause.constraint.index`, read by
  `uniqueViolationIndex` (`src/errors.ts`; returns the name, `"unrecognized"` for an unknown P2002
  shape, or `undefined` for other errors). Known names: `users_email_key`,
  `users_display_name_discriminator_key`, `scores_user_id_game_id_puzzle_date_key`,
  `price_is_nice_puzzles_puzzle_date_round_key`, `price_is_nice_puzzles_puzzle_date_steam_app_id_key`.
- `meta.driverAdapterError.cause.originalMessage` is MySQL's text and **contains the duplicate value**,
  e.g. the email address. Never log these errors raw.
- The shape is adapter-specific and undocumented; re-run the registration and score tests after any
  Prisma upgrade. Index names come from Prisma's default naming, so renaming fields renames them.
- Confirmed: the email unique index is case-insensitive.

## Open questions

- Where the verification link points (an API endpoint or a page); decide in step 4. Points to weigh:
  - Email security scanners and link previewers open links automatically. A link that verifies on
    `GET` can be triggered without the user clicking; for password reset it would consume the token.
    A page with a button that sends a `POST` avoids this.
  - A token in the query string ends up in server access logs, browser history, and `Referer`
    headers; a token in the URL fragment (`#token=...`) is never sent to a server, but then a page
    must read it with JavaScript. `buildVerificationUrl` is the one place to change.
- Address squatting: someone can register a stranger's address. The owner then can't register
  (they get the "already registered" email) and doesn't know the password. Likely answer for step 4:
  password reset works for unverified accounts and marks the email verified (it proves mailbox
  ownership), and the "someone tried to register" email points to password reset. Also decide
  whether unverified accounts expire, and whether unverified accounts keep being allowed to log in
  (decision 12).
- Server-side score validation per game (puzzle generation options 2 or 3), if ever: would need
  the generator in TypeScript and probably a daily-puzzle table (seed + generator version).
  Price Is Nice already has its puzzle on the server (decisions 35–43).
- Whether Steam's terms allow store data in a hosted public game (names, prices, screenshots), and
  whether the store API's rate limits hold up in production (one pick per day should be far below them).
- What happens to the hosted service after the semester ends.

## Release blockers (before public hosting)

Deferred by the November 3 priority change; none blocks client development against a local server.

- Step 4: email verification endpoint, password reset, real email sender; address squatting and
  the unverified-login decision (12).
- Step 6: rate limiting on auth endpoints (login is open to password guessing until then), security
  headers. (CORS is done, decisions 44–50; production still needs its real origin in `CORS_ORIGINS`.)
- Rotate `STEAM_API_KEY`: the original key is public in the Unity repo's history. Production gets a
  new key, set only on the server.
- Step 7: server Docker image, production database user, TLS to the database, `migrate deploy`.

## Prisma 7 notes (upgrade complete)

- **Versions:** install with an explicit `@7` and `--save-exact`; a bare `npm install prisma`
  resolves to the Prisma 8 line, which does not support MySQL. All three Prisma packages must
  have the same version. Prisma 7 is supported for 18 months after Prisma 8's general availability.
  Prisma recommends TypeScript 5.9; TypeScript 7 has worked so far.
- **Generator:** `provider = "prisma-client"`, `output = "../src/generated/prisma"`,
  `moduleFormat = "esm"`, `importFileExtension = "js"`. Prisma's docs suggest
  `importFileExtension = "ts"` if tsx fails with `Cannot find module './internal/class.js'`;
  that error did not occur, and `"ts"` would break a later `tsc` production build.
- **Nothing runs automatically anymore:** `migrate dev` does not generate the client, and
  `migrate dev` / `migrate reset` do not seed. Run `npx prisma generate` and `npm run db:seed` explicitly.
- **`prisma generate` requires `DATABASE_URL` to be set**, even though it never connects
  (`env()` is checked when the config loads). In the Docker build, give only that step a placeholder:
  `RUN DATABASE_URL="mysql://build:build@localhost:3306/build" npx prisma generate`.
  Do not loosen `prisma.config.ts`; a strict check gives clear errors for `migrate deploy`.
- **Pool settings (db.ts), chosen deliberately:**
  - `connectionLimit: 10` (driver default, written out; revisit for the hosted DB's connection limit)
  - `connectTimeout: 5_000` ms (driver default 1s is too tight across a network)
  - `idleTimeout: 300` seconds (driver default 1800s; cloud networks drop idle connections)
- **MySQL 8.4 authentication bug (found and fixed):** `caching_sha2_password` has a fast path
  (server-side cache) and a full path (needs RSA public key retrieval over non-TLS connections).
  The cache is emptied when MySQL restarts, so the app failed with "Pool failed to retrieve a connection"
  after every database restart until the CLI logged in first.
  - Development fix: `allowPublicKeyRetrieval` from `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` (true in local `.env`).
  - Production: use TLS to the database instead; config.ts rejects the flag for non-local hosts.
  - If the server ever runs inside Docker Compose (host `db`), the guard will reject it by design;
    switch local development to TLS at that point rather than adding `db` to the allowed hosts.
- **Verification procedures:**
  - Restart test: stop the server, `docker compose restart db`, wait for `ready for connections`
    in `docker compose logs db --tail 5`, run no CLI command, start the server, request `/games/minesweeper`.
  - Database-down test: stop the db while the server runs; expect a 500 within ~10 s,
    then recovery without restarting the server once the db is back.

## Verification procedures (other)

All use the helpers in DEV_COMMANDS.md. The `npm run dev` terminal must print nothing except
emails from the console sender; any other output means an error reached the logged 500 path.
Clean up with the `@example.com` delete afterwards.

- **Body parsing:** POST to `/auth/register` with `-H 'Content-Type: application/json'`
  (the parser runs before routing, so this works for any path). Expected: `-d '{bad'` → 400
  `invalid_json`; `'"hello"'` → 400 `invalid_json`; a ~20 KB body → 413 `payload_too_large`;
  `charset=latin1` → 415 `unsupported_charset`; `Content-Encoding: bogus` → 415
  `unsupported_encoding`; Content-Type `text/plain` → 415 `unsupported_media_type`.
- **Registration** (`reg`):
  - New email → 202 + verification email printed; same email with different case/spaces and another
    name → identical 202 + "someone tried" email, with similar response time.
  - Bad email / short password / bad display name / `[]` / `text/plain` → 400 `invalid_email`,
    `invalid_password`, `invalid_display_name`, `invalid_body`, 415.
  - DB: one user and one token; `LOWER(HEX(token_hash))` equals `tokhash TOKEN`.
  - 409 path: temporarily fix the discriminator at `1000`. Register a new email with name `Alice`
    (creates `Alice#1000`, 202), then another new email with `Alice` → 409, then an existing email
    with `Alice` → 202 + "someone tried" email. Revert afterwards.
- **Login** (`signin`): correct → 200, `expiresAt` 30 days out, `emailVerified:false`; uppercase
  email with spaces → 200; wrong password and unknown email → identical 401 `invalid_credentials`
  with similar times; `[]` → 400 `invalid_body`; `text/plain` → 415; `-i` shows
  `Cache-Control: no-store`; session token hash matches a row.
  Rehash: set `timeCost: 3`, log in, hash contains `t=3`; revert to 2, log in, hash back to `t=2`.
- **Sessions** (`me`, `signout`): valid token → 200 without `id`; no header → 401
  `authentication_required` with `WWW-Authenticate: Bearer`; `Bearer abc` and a one-character change
  → 401 `invalid_token`; lowercase `bearer` → 200; expire via
  `UPDATE sessions SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 DAY` → 401, and the next login
  deletes the expired row; logout → 204, then `me` and a second logout → 401.
- **Scores** (`submit`, `D=$(date -u +%F)`): today → 201 with `puzzleDate` = `$D`; again → 409
  `already_submitted`; score 0 → 201; scores `-1`, `1.5`, `1000001`, `'"500"'` → `invalid_score`;
  version 0 → `invalid_formula_version`; `2026-13-01` → `invalid_puzzle_date`; yesterday and
  tomorrow → `puzzle_date_closed` (yesterday is accepted during the first hour after midnight UTC);
  slug `nope` → 404, `Bad_Slug` → `invalid_slug`; empty `$T` → 401; DB `puzzle_date` equals `$D`.
  Grace window: temporarily set `GRACE_PERIOD_MS` to 48 h, yesterday → 201; revert.
- **Score history** (`loginas`, `myscores`; test data in DEV_COMMANDS.md). With test1's 73 sudoku
  rows (today plus days 1–75 ago, skipping days 10–12):
  - `limit=30` pages: 30 rows (`nextBefore` = 32 days ago), 30 rows (62 days ago), 13 rows (`null`);
    each `nextBefore` passed as `before` continues without overlap; scores jump from 109 to 113 (gap).
  - `limit=13&before=<62 days ago>` → 13 rows and `nextBefore: null` (no empty extra page).
  - `limit=1` → today's row; `limit=1&before=$D` → yesterday's; no `limit` → 30 rows.
  - A game with no scores → `200 {"scores":[],"nextBefore":null}`; test2 sees none of test1's scores.
  - `before=0999-01-01` → 400 `invalid_before`.
  - **Query plan:** `EXPLAIN` needs realistic data. With only test1's sudoku rows in the table, the
    index condition matches every row, so MySQL correctly prefers a full scan plus filesort
    (`key` NULL). After the bulk insert for other players and games and `ANALYZE TABLE scores`, both
    plans use `scores_user_id_game_id_puzzle_date_key` (`ref` without `before`, `range` with it),
    `Extra` shows `Backward index scan`, and there is no `Using filesort`. Don't use `FORCE INDEX`
    to "pass" this check: the real query has no hint.
- **Price Is Nice puzzles** (`puzzle`, verified November 17, 2026): `puzzleDate` missing, `2026-13-01`,
  or repeated → 400 `invalid_puzzle_date`; two days ago and tomorrow → 400 `puzzle_date_closed`;
  `Bad_Slug` → `invalid_slug`; `nope` → 404 `game_not_found`; `sudoku` → 404 `puzzle_not_served`.
  Today → 200 in ~12 s the first time after a server start (app list download), then ~10 ms with
  `Cache-Control: public, max-age=300`; tomorrow's row appears within a second (look-ahead). Delete
  today's row and send 5 requests at once → all 200 with the same game, exactly one row.
  A second instance with `PORT=3901 STEAM_API_KEY=` logs "disabled" at startup and answers 503
  `puzzle_unavailable` for a date with no row. Not yet exercised: Steam unreachable, and the cooldown.
- **Leaderboards** (`board`; verified November 24, 2026, on a second instance on port 3901). Six
  players with scores inserted by SQL for sudoku: today 700, 500, 500 (later), 0, and a 700 at formula
  version 2; past days with one player's 900 on two days and another's earlier 900.
  - Daily: ranks 1, 2, 2, 4 with the earlier 500 first; the version-2 score absent. All-time: the two
    900s share rank 1 (earlier first), the player with two 900s shows the earlier day, then 3, 4, 5;
    the version-2 player absent.
  - `limit=2` with `offset` 0, 2, 4: no overlap, `nextOffset` 2, 4, `null`; an offset past the end →
    `[]` and `null`. Logged in: `me` has the player's rank even when off the page; a player without
    a score today → `me: null`; guest → `me: null`.
  - Errors: missing / `2026-13-01` / `0999-01-01` `puzzleDate` → `invalid_puzzle_date`; `2099-01-01`
    → `puzzle_date_in_future`; `limit` 0, 101, repeated → `invalid_limit`; `offset` -1, `1e3`, 1000001
    → `invalid_offset`; `Bearer abc` → 401 `invalid_token`; `Bad_Slug` → `invalid_slug`; `nope` → 404;
    a game with no scores → `200` with `[]`, `null`, `null`. `Cache-Control: no-store`.
  - Query plans with the bulk data from `loadscores` (DEV_COMMANDS.md, Leaderboard test data): decision 59.
- **CORS** (verified November 17, 2026, on a second instance with `CORS_ORIGINS` of two https
  origins and `CORS_ALLOW_LOCALHOST=true`): preflight from an allowed origin → 204 with
  Allow-Origin/-Methods/-Headers/Max-Age; from another origin → 204 with only `Vary: Origin` and one
  log line; allowed GET → Allow-Origin; a 401 from an allowed origin → Allow-Origin; any
  `http://localhost` port allowed; `https://localhost` and `null` rejected; no `Origin` → unchanged
  apart from `Vary`; `OPTIONS` without preflight headers → 404. Startup refused for a trailing
  slash, a path, `http` on a public host, and `CORS_ALLOW_LOCALHOST` with a remote `DATABASE_URL`.
- **Schema constraints:** raw inserts into `scores` with score `-1` fail (out of range); a duplicate
  (user, game, date) fails on the unique key; deleting a game with scores fails (RESTRICT);
  deleting the user cascades.
- **Email config:** removing `EMAIL_TRANSPORT`, or setting an unknown value, stops the server
  at startup with a zod error.

## Roadmap

1. ~~Upgrade to Prisma 7~~ (done October 29, 2026)
2. ~~Users table with the account design above~~ (done October 29, 2026)
3. ~~Registration~~ (done November 2, 2026)
4. ~~Login with tokens, `/auth/me`, logout~~ (done November 3, 2026; was step 5)
5. Scores (was step 8, pulled forward):
   - ~~`scores` table~~, ~~`POST /games/:slug/scores`~~ (done November 3, 2026)
   - ~~Score history, `GET /games/:slug/scores/me`~~ (built November 4, verified November 5, 2026).
     The client-usable API is complete; client work can start against a local server (CLIENT_TODO.md).
   - ~~Leaderboards, daily and all-time~~ (done November 24, 2026; decisions 51–61)
   - ~~Price Is Nice puzzles, `GET /games/:slug/puzzle`~~ (done November 17, 2026; decisions 35–43,
     docs/price-is-nice-puzzle.md)
6. **Next:** email verification endpoint and password reset (real email sender behind the interface);
   settle the open questions on links, address squatting, and unverified login first.
   Called "step 4" in the decisions and release blockers above.
7. Hardening ("step 6" above): rate limiting on auth endpoints, security headers, ~~CORS for WebGL~~
   (done November 17, 2026, decisions 44–50); breached-password check; cleanup of expired sessions
   and tokens.
8. ("Step 7" above) Dockerfile for the server (placeholder `DATABASE_URL` for `prisma generate`; confirm argon2's
   native binary works in the image); production database user, TLS to the database,
   and `prisma migrate deploy`

## Unity integration

Client-side obligations are tracked in CLIENT_TODO.md (Unity repo). Background:

- **The Editor and WebGL builds behave differently.** In the Editor, Unity makes the request itself;
  in WebGL the browser makes it and enforces CORS and mixed-content rules. Local development uses
  the Editor against a local server, which needs neither. Test the WebGL build against the hosted API.
- **CORS:** a JSON `POST` (and any request with `Authorization`) triggers a preflight `OPTIONS`,
  answered by `src/cors.ts` (decisions 44–50). The allowed origin must be the page that runs the
  game; on itch.io that is an itch.zone domain, not itch.io. Not yet confirmed: run the real build
  and read the "CORS: rejected origin" log line, then add it to `CORS_ORIGINS`. For a local WebGL
  build, set `CORS_ALLOW_LOCALHOST=true`.
- **HTTPS:** an HTTPS page cannot call an `http://` API, so a WebGL build can only use the hosted API.
- **Content-Type:** older `UnityWebRequest.Post(url, string)` sends form-encoded data, which gets
  `415`. The `UploadHandlerRaw` pattern (with `Content-Type`, `Authorization`, and `timeout = 15`)
  is in README.md.
- **Errors:** on 4xx, `req.result` is `ProtocolError` but the body is still readable; parse
  `{ error: { code, message } }` and branch on `code`. Network failures have no body.
- Validate in Unity for quick feedback, but the server is authoritative.
- Registration success is a generic "check your email" response with no tag; the screen should
  say exactly that, plus the guest-score warning.
- The game draws on a canvas, so browser password managers can't autofill or save passwords.
- **Session tokens:** stored by the game (WebGL `PlayerPrefs` is backed by IndexedDB), sent as
  `Authorization: Bearer`. On any 401, discard and show login; on logout, discard regardless of the
  response. `GET /auth/me` checks a stored token at startup.
- **Puzzle dates:** Unity picks the daily puzzle by the UTC date and submits that date. Exception:
  Price Is Nice gets its game from `GET /games/price-is-nice/puzzle` (the main menu preloads it).
- **Score history:** one request per game. The history screen follows `nextBefore` until it's `null`,
  keeps only the current formula version's scores, then sorts by date or score (stable sort, date
  as tiebreaker). Before starting a puzzle, `?limit=1` tells whether today's was already played.
- **Leaderboards:** request the daily board with today's UTC `puzzleDate` and the all-time board,
  sending the token when logged in so `me` can be shown (pinned, even off-page). Follow `nextOffset`
  to load more, skipping entries whose tag is already shown. When a game's formula changes, bump its
  version in Unity and in the server's seed together, or the game's boards won't show new scores.

## Working style

Since November 17, 2026, Claude Code also works in this repository directly (it built the Price Is
Nice puzzles). The notes below describe the original Claude Project workflow.

The developer is building this step by step to understand every piece: explain each
step and the reasoning behind it, have them run commands themselves, and verify results
before moving on. To save usage, the developer pastes command output only when it doesn't
match what was expected.

- Claude can't see the repository; only this file is in the Project's knowledge. Ask the developer
  to paste the current version of any file before changing it, rather than writing code against an
  assumed version.
- New work is split into numbered pieces, each with its checks; the developer confirms when a piece's
  checks pass.
- At the end of a session, Claude sends full updated versions of this file and any other changed docs.
  The developer replaces the Project's copy of this file; a session that ends without this leaves
  the next one working from stale context (happened after the November 4 session).
- If code the developer sends doesn't match this file, search the Project's past chats before
  designing anything: the work may already exist.
