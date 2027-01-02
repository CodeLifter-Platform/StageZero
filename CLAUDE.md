# CLAUDE.md — StageZero

> **Platform standards:** this repo follows the CodeLifter harness in the sibling
> `Platform-Standards` repo (`../Platform-Standards/HARNESS.md` locally, loaded
> automatically via the folder-level CLAUDE.md symlink; otherwise
> `github.com/CodeLifter-Platform/Platform-Standards`). If that file isn't on disk —
> CI, cloud, or a lone clone — fetch it before doing UI, architecture, or CI work.
>
> **Design system:** new UI is built from the **CodeLifter Design System** in the sibling
> `Platform-Design` repo (`../Platform-Design/readme.md` locally; otherwise
> `github.com/CodeLifter-Platform/Platform-Design`). Read `readme.md`, then `tokens/`, then
> the component's `.prompt.md` — before any markup. If it doesn't have the component, token,
> accent, or pattern the work needs, stop and ask for it to be added — don't invent or
> approximate one. Rules: `Platform-Standards/design/design-system.md`.

<!-- App-specific rules only. Platform-wide standards live in the harness. -->

StageZero is a dynamic-DNS tool: an ASP.NET Core Web API (.NET 10, EF Core/SQLite, Serilog)
with a React + TypeScript web app (Vite, `web/`) that it serves from `wwwroot`, keeping
domains pointed at the right IP addresses automatically. It also
publishes hostnames through Cloudflare Tunnels and puts Cloudflare Access policies in front
of them. The repo also publishes the `Lifted.BlazorAuth.Basic` NuGet package.

## Quick start

```bash
dotnet build StageZero.sln
dotnet run --project StageZero                 # API on https://localhost:5001
dotnet test tests/StageZero.Tests
cd web && npm ci && npm run dev                # web app on http://localhost:5173, /api proxied
cd web && npm run lint && npm run typecheck && npm test
cd web && npm run build                        # into StageZero/wwwroot, served by the API
```

## App-specific notes

- **This repo is PUBLIC.** Its macOS CI legs stay on GitHub-hosted runners; the
  `runs-on: macbook` rule applies to private repos only
  (`Platform-Standards/process/versioning-ci.md`).
- **One Cloudflare API token, saved on Settings, for everything** (`Services/Cloudflare/`).
  DNS, tunnel and Access code gets it from `ICloudflareCredentialService`; no route takes a
  token from a request. Its required permissions are `CloudflareCredentialService.RequiredPermissions`,
  which the Settings page renders — change the list there, not in copy.
- **Several domains, one selected** (`Services/Domains/`, `web/src/app/domains.tsx`). A domain is a
  zone with a DNS provider, a tunnel, or both. `TunnelConfigs` has one row per zone and domains may
  share a tunnel; Cloudflare replaces a tunnel's whole rule set on a push, so **always push through
  `TunnelSyncService`, which sends every domain on that tunnel**. A route's domain is derived from
  its hostname on the server, never taken from the caller. Screens about one domain read it from
  `useDomains()` and sit inside `NeedsDomains`.
- **R2 Storage is buckets, their domains, their objects and per-app credentials**
  (`Services/Storage/`, `Api/StorageEndpoints.cs`, `web/src/pages/storage/`). Buckets and
  domains go through Cloudflare's REST API (`CloudflareR2Service`). Objects go through R2's S3
  API (`R2ObjectStore`, AWSSDK.S3) with credentials **derived on the server from the saved
  token** (access key = token id, secret = SHA-256 of the value; `R2S3Credentials`); never store
  a separate S3 secret and never send one to the browser. Uploads are a raw `PUT` body streamed
  to R2 (the endpoint lifts Kestrel's body limit per request); downloads are ten-minute
  presigned links. Per-app credentials are **account-owned API tokens** scoped to buckets
  (`CloudflareAccountTokenService`); the token value and derived S3 pair are in exactly one
  response (create or roll) and the list never carries them. The one token needs
  `Workers R2 Storage: Edit` and, for credentials, `API Tokens: Edit`. UI is the design
  system's `FileBrowser` + `FileDrop`, vendored.
- **Cloudflare Access is on by default for new tunnel routes.** Access is account-scoped
  while DNS is zone-scoped, so the API token needs `Access: Apps and Policies Edit` and
  `Access: Service Tokens Edit` on top of the tunnel and DNS permissions
  (`..Documentation/CLOUDFLARE_ACCESS_SETUP.md`). A minted service token's client secret
  is returned by Cloudflare exactly once — never log it, store it, or write it to disk.
- **Web stack is a recorded exception to the Next.js/Vercel web standard**
  (`Platform-Standards/architecture/web.md`, "Recorded exceptions"): StageZero must run on
  the operator's own network, so the web app is a Vite + React SPA built into the API
  host's `wwwroot`, one container. Keep the rest of the standard: TypeScript strict, ESLint,
  Vitest + MSW, dark + light.
- **UI comes from Platform-Design, vendored verbatim** in `web/src/design` (the list is in
  `web/scripts/sync-design.mjs`). Never edit those files; `npm run design:sync` copies them
  from the sibling checkout and `npm run design:check` (CI) fails on drift. Screens import
  them through `web/src/ui.ts` only. `web/src/components/Notice.tsx` is a composition
  (Card + StatusDot) standing in for an inline alert the design system doesn't have yet.
- **Theme = `web/src/theme/stagezero.css`.** It is this app's port of
  `Platform-Standards/design/tokens.md`: it re-points the design system's `--cl-*` roles to
  the locked StageZero teal (`#14b8a6` / light `#0f766e`) and the harness's light-warm
  canvas. It is the only file in `web/` that names a colour (a test and an ESLint rule
  enforce it); views use `var(--cl-*)`. Change `tokens.md` first, then this file.
- **The API is the boundary.** Every operator route needs the session cookie
  (`StageZero/Api/Session.cs`); every non-GET needs the `X-Requested-With: StageZero`
  header; errors are problem details whose `title` is safe to show. A Cloudflare token
  goes in and never comes back out; a minted service-token secret is in exactly one
  response. Business rules live in `Services/`, never only in the web app.
- **Help & Feedback and crash reports follow `Platform-Standards/process/feedback.md`**
  (`web/src/feedback/`, `Services/Feedback/`). The browser posts to `/api/feedback` and the
  server relays; the token is compiled in from `FEEDBACK_TOKEN` and never reaches the browser,
  a log or the repo. A crash report is sent only from its button, after all of it was shown,
  and never holds an error's message, a URL or a path (`report.test.ts`). A report that can't
  be sent goes to the outbox, and a failed read of known issues is never "no known issues".
- **Docs live in `..Documentation/`** (`LivingSpec.md`, `OnboardWeb.md`,
  `OnboardDocker.md`, runbooks). A change to what the app does updates `LivingSpec.md` in
  the same commit.
- **Two products, two tag namespaces, both versioned from git tags.** The app is
  `vX.Y.Z[-pre]`: `build.yml` runs `next-version.sh` (verbatim from the platform template),
  `X.Y.Z-pre` on every merge into `main`, RELEASE MINOR / RELEASE MAJOR via `promote.yml`.
  Its artifact is the container image (amd64 + arm64) on
  `ghcr.io/codelifter-platform/stagezero`, mirrored to Docker Hub when `DOCKERHUB_*` are
  set. The NuGet library is `basicauth-vX.Y.Z[-pre]`: `basic-auth-nuget-publish.yml` runs
  `next-prefixed-version.sh` (`TAG_PREFIX=basicauth-v`), publishes a pre-release only on
  merges that change `Lifted.BlazorAuth.Basic/`, and RELEASE BASICAUTH
  (`release-basicauth.yml`) promotes it. Neither script may read the other's tags. Never
  create tags by hand and never add a `tags:` trigger.
- **Two databases.** SQLite (default) or PostgreSQL, chosen in the web app (Settings →
  Database, or the first-run page; saved in `database.json`, `Data/DatabaseChoice.cs`) or by
  `STAGEZERO_DB_PROVIDER` / `STAGEZERO_DB_CONNECTION`, which win. Switching runs one way and
  only into an empty database; never add a path that writes into one holding data. Settings
  can also find servers on the machine and create StageZero's own PostgreSQL container
  through the Docker socket (`Services/Database/PostgresProvisioner.cs`), but only when
  `docker-compose.provision.yml` mounted it: that mount is root on the host, so it stays
  opt-in, signed-in only, and documented as such. A model change needs a migration for **each**:
  `dotnet ef migrations add <Name> --project StageZero --context ApplicationDbContext` and
  `... --context PostgresApplicationDbContext --output-dir Data/Migrations/Postgres`
  (move the Postgres snapshot if EF drops it in a nested `StageZero/StageZero/`). Run the
  suite on Postgres with `STAGEZERO_TEST_POSTGRES=<server connection string>`.
  Email compares without case on both: `NOCASE` on SQLite, `citext` on PostgreSQL (the
  Postgres context overrides the column). Keep any new email column the same way.
