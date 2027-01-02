# StageZero — Living Spec

The current state of the application. Maintained alongside the code: a change that alters
what StageZero does updates this file in the same commit.

## What it is

StageZero is a **self-hosting control panel for Cloudflare**: an ASP.NET Core Web API with a
React web app that keeps
domains pointed at the right IP address (dynamic DNS), publishes local services to the
internet through a Cloudflare Tunnel, and puts a Cloudflare Access policy in front of every
hostname it publishes. It is for one operator running services at home or on a small
server, and it runs anywhere .NET 10 or Docker runs. The repo also publishes the
`Lifted.BlazorAuth.Basic` NuGet package, whose services provide the username/password
authentication the app itself uses (its Blazor components are no longer used by StageZero).

## Status

**Beta, in development.** The app follows the platform versioning contract: the version comes
from the git tags (`.github/scripts/next-version.sh`), every merge into `main` publishes the
next patch as `X.Y.Z-pre`, and RELEASE MINOR / RELEASE MAJOR (`promote.yml`) rebuild the
newest pre-release's commit as a release. What ships is the container image: linux/amd64 and
linux/arm64, pushed to `ghcr.io/codelifter-platform/stagezero` and mirrored to Docker Hub
when configured, signed with cosign (keyless) with a provenance attestation and SBOM. A
pre-release moves the `pre` tag; a release moves `X.Y`, `X` and `latest`. The NuGet library
is versioned the same way in its own tag namespace, `basicauth-vX.Y.Z[-pre]`: a merge that
changes `Lifted.BlazorAuth.Basic/` publishes its next pre-release, and RELEASE BASICAUTH
(`release-basicauth.yml`) promotes one ([NUGET_PUBLISHING.md](NUGET_PUBLISHING.md)). CI holds
one GitHub secret, `OP_SA_APP`; every other value it needs (deploy key, Docker Hub, NuGet and
release-notes tokens) is read from the 1Password item `APP-StageZero/ci` at run time
([SERVICES.md](../SERVICES.md)).

## Features

**Working today**

- **Several domains, one selected** (`Services/Domains/DomainService.cs`, `Api/DomainEndpoints.cs`,
  `web/src/app/domains.tsx`). A managed domain is a Cloudflare zone with a DNS provider, a
  tunnel, or both; the list is derived from those, there is no table of its own. The
  **Domains** page lists them (DNS records, tunnel, routes), adds any zone the saved token can
  see, and removes one: refused while it has routes, and it changes nothing at Cloudflare. The
  picker in the top bar chooses the domain that **DNS Configuration**, **Tunnel Setup** and
  **Tunnel Routes** are about, remembered per browser; the default is the first with a tunnel.
  Every domain shares the one API token and so one Cloudflare account. Storage, Access identity
  providers and service tokens belong to the account and are the same whichever is selected.
- **Dynamic DNS.** `IpMonitorBackgroundService` polls the public IP (every 180 s), and
  every check runs `DnsVerificationService`, which rewrites any auto-update record in
  Cloudflare that doesn't match — after a change, or after someone edits the record by
  hand. The update is a PATCH of the address alone, so the record's proxy (orange cloud),
  TTL, comment and tags are left as they are. Only **A** records are auto-updated
  (`DnsRecord.SupportsAutoUpdate`): the IP lookup finds the IPv4 address, and the add/edit
  dialogs, the Cloudflare import and the verifier all apply that rule. AAAA and CNAME
  records are tracked but never auto-updated. Each check lists every zone with tracked
  records once (all pages — Cloudflare pages at 500 records) and matches the records in
  memory, taking each record's current ID from the listing. Each provider can be switched
  off without stopping monitoring. A change is
  published on the singleton `IIpChangeNotifier`; `GET /api/ip/events` streams it to the
  browser as server-sent events (first event: the IP as it stands), which the top-bar chip
  and the IP Monitor page listen to (no polling). UI: **IP Monitor** (history) and **DNS Configuration** (the selected domain's records). A check with no usable token saved is skipped with a warning in the log.
- **One Cloudflare API token, on Settings** (`Services/Cloudflare/`, `Api/SettingsEndpoints.cs`,
  `web/src/pages/settings/`). The settings gear at the far right of the top bar (the design
  system's `SettingsButton`, automation id `nav-settings`, selected while `/settings` shows; the
  one gear in the app) opens **Settings**, where the
  operator adds, checks, replaces and removes the single token every feature uses — DNS,
  the tunnel and Access — kept in the single-row `CloudflareCredentials` table with its
  account. The page always shows the seven permissions it needs (Account → Cloudflare Tunnel,
  Access: Apps and Policies, Access: Service Tokens, Workers R2 Storage, API Tokens, all
  Edit; Zone → DNS → Edit; Zone → Zone → Read), served from `CloudflareCredentialService.RequiredPermissions`. Saving calls
  Cloudflare's verify endpoint (user token, then account token) and refuses a disabled,
  expired or not-yet-valid token, naming the start date; works out the account from
  `GET /accounts` (the given Account ID if the token sees it, else the only one; several
  without an ID is refused; none is allowed and means DNS only); refuses a token for another
  account while a tunnel is saved; then runs one read-only probe per permission and returns
  *Granted*/*Missing* with what it saw. DNS → Edit can only be shown as readable records; the
  first update proves the write. `POST /check` re-verifies and re-probes; `DELETE` forgets
  the token (it keeps working at Cloudflare until deleted there, which the page says). No
  other route takes a token: `/api/dns/zones` is a GET, and Tunnel Setup's account, create
  and adopt calls read the saved token, so the token travels in exactly one request.
- **Public IP by consensus.** `PublicIpResolver` asks three independent services in
  parallel — Cloudflare's `1.1.1.1/cdn-cgi/trace`, ipify, and AWS `checkip` — with a 5-second
  timeout each. Only a public IPv4 address counts as an answer (an HTML captive-portal
  page, a private or reserved address, anything malformed is discarded). Two sources must
  agree for the IP to change; a lone answer can only confirm the last known IP. Otherwise
  the check is inconclusive: nothing is recorded and DNS is left alone.
- **IP history grows with changes, not time.** Each `IpCheck` row is a run: the check that
  first saw an address (`CheckedAt`), the last one to confirm it (`LastConfirmedAt`), and
  how many did (`Confirmations`). An unchanged check extends the current row; a change
  starts a new one. Upgrading folds the old one-row-per-check history into runs (a real
  month of 2,715 rows became 11, every check still counted).
- **Cloudflare Tunnel routes** (`Services/Tunnel/`). With the Settings token's account,
  create or adopt a tunnel, then map hostnames to local services; `TunnelSyncService` pushes ingress rules and
  proxied CNAMEs to Cloudflare. The setup page prints the connector install command for
  macOS, Windows, Linux, and Docker. UI: **Tunnel Setup** and **Tunnel Routes**, in that order in the nav.
  Each domain has one tunnel (`TunnelConfigs`, unique per zone), its own or one shared with other
  domains. Cloudflare replaces a tunnel's whole rule set on a push, so a push always carries the
  enabled routes of **every** domain on that tunnel. A route belongs to the most specific domain
  containing its hostname, worked out on the server (`TunnelRouteService.AssignDomainAsync`,
  `Services/DomainNames.cs`), and its CNAME goes in that zone. A hostname outside every domain with a
  tunnel is refused, as is renaming a route into another domain: that would leave the old hostname
  up without its Access policy. A domain with enabled routes can't leave a shared tunnel. A route
  saved before any tunnel exists has no domain until the one it fits is set up. `GET
  /api/tunnel/routes` and the config and connector-token calls take `?zoneId=`; the latter two
  work without it while only one domain has a tunnel, and otherwise ask for a domain.
- **R2 Storage** (`Services/Storage/`, `Api/StorageEndpoints.cs`, `web/src/pages/storage/`). The
  **Storage** page lists the account's R2 buckets and creates and deletes them (name checked
  against Cloudflare's rule before the call, location hint and storage class from fixed lists,
  a duplicate refused as a conflict), and for a chosen bucket manages the hostnames in front of
  it: the r2.dev public address switched on or off, and custom domains attached, paused, given a
  minimum TLS version and removed. A custom domain must sit in a zone the saved token can see;
  the zone is worked out on the server (the most specific match), never taken from the caller,
  and Cloudflare writes the DNS record and certificate itself, reporting ownership and TLS
  status which the page shows. Opening a bucket shows two tabs. **Files** is the design
  system's `FileBrowser` over R2's S3 API (`R2ObjectStore.cs`, AWSSDK.S3 against
  `<account>.r2.cloudflarestorage.com`, or the `eu`/`fedramp` host for a jurisdiction bucket):
  one folder at a time (prefix + delimiter), folders first, double-click to open a folder or to
  download a file through a ten-minute signed link, a `FileDrop` that streams each file as a raw
  `PUT` body through the API to R2 with a progress bar per file (up to 5 GB, the single-PUT
  limit; same name replaces), **New folder** (a zero-byte marker object), and delete of the
  selected files and folders (a folder goes with everything under it). The S3 credentials are
  derived on the server from the saved token itself, Cloudflare's rule: access key = the token's
  id, secret = SHA-256 of its value; nothing new is stored and nothing reaches the browser.
  **App credentials** (`CloudflareAccountTokenService.cs`) mints one account-owned API token per
  app, named for it, scoped to chosen buckets with *Workers R2 Storage Bucket Item Read* or
  *… Write*, optionally expiring; the one response carries the token value and the derived S3
  pair, the page shows them once behind an "I have saved the secret" gate, and the list never
  does. Credentials can be rolled (new secret, same id) and revoked; the token StageZero itself
  runs on is refused. Everything uses the Settings token with the account permissions
  **Workers R2 Storage → Edit** and, for credentials, **API Tokens → Edit**, both
  probed on save like the others.
- **Cloudflare Access** (`Services/Access/`). Every new route gets an Access application,
  default mode `identity` (owner email). Modes: `identity`, `service_token`, `both`, `none`.
  Minted service-token secrets are shown once in a dialog and never logged or stored;
  `IAccessSecretSink` is the extension point for sending them to a vault. Missing token
  permissions are detected and named before anything is provisioned. Detail:
  [CLOUDFLARE_ACCESS_SETUP.md](CLOUDFLARE_ACCESS_SETUP.md).
- **Username/password authentication** via the in-repo `Lifted.BlazorAuth.Basic` library's
  services, carried over HTTP by `Api/AuthEndpoints.cs`. A sign-in issues an encrypted,
  HTTP-only, SameSite=Strict session cookie (`stagezero.session`, 7 days sliding, Data
  Protection key ring). **It survives a reload and a restart.** Every request re-reads the
  user and checks a stamp of their id, email and password hash (`Api/Session.cs`), so a
  deleted, deactivated or locked-out account, or a changed password or email, ends every
  other session at its next request. A user who owes account setup (an unverified email
  after a reset, or the one-time password from `reset-password`) is signed in but gets 403
  from everything except finishing it, on `/account-setup`.
  `/setup` creates the first admin from one form (email, password) when no users exist;
  there is no email verification step, because the first person to reach a fresh install
  is the operator and the address is a login, not a proof. **StageZero never sends
  email.** `/forgot-password` (and the change-password dialog's re-verification) write
  their 6-digit code to the server log as an unmissable banner
  (`Services/Auth/ServerLogCodeService.cs`, heading `STAGEZERO PASSWORD RESET CODE`), the
  pages say so, and the startup log says where a code will land. Whoever can read the log
  controls the server, which is who may reset the admin. When the logged code is out of
  reach, `dotnet StageZero.dll reset-password <email>` on the server prints a one-time
  password (the next sign-in must replace it) and lifts any lockout; deleting the `Users`
  row to bring `/setup` back is the last resort. The auth pages are reachable by direct URL
  and reload.
- **Brute-force limits** (`Lifted.BlazorAuth.Basic/Services/AuthThrottle.cs`, `AuthService`):
  codes come from `RandomNumberGenerator`, compare in constant time, and are void after
  5 wrong guesses; 5 wrong passwords in a row lock the account for 15 minutes (a success
  clears the count, and an unknown email pays the same BCrypt cost as a wrong password);
  and a per-address sliding window (10 per 15 minutes) throttles failed sign-ins and every
  reset request or wrong reset code. The address is the request's, after
  forwarded headers.
- **Registration with codelifter.net, and optional email from it.** The first-run page has
  *Register this install with codelifter.net*, ticked by default with a line saying what it
  sends: setup then posts the admin email, the app id and the version to
  `/api/app-users/register` (`Services/CodeLifter/CodeLifterRegistration.cs`), which records
  who runs StageZero and subscribes nobody. Best-effort with a 5-second timeout; a failure
  never fails setup. The newsletter and StageZero updates are on **Settings → Email from
  CodeLifter** (`/api/settings/email-updates`), each its own request to the site's
  double-opt-in subscriptions API for the signed-in address (the library's `ISignupOptIn`
  extension point), so each gets its own confirmation email. **Manage email preferences**
  (`POST /api/settings/email-updates/manage-link`, `CodeLifterManageLink.cs`) asks the site
  to email the signed-in address a one-hour link to a page that switches each list on or
  off; the inbox is the credential, so StageZero stores nothing for it and the request
  carries only the signed-in address. A blank `CodeLifter__SubscriptionsUrl` switches all
  of it off and hides it.
- **Help & Feedback** (`web/src/feedback/`, `Api/FeedbackEndpoints.cs`,
  `Services/Feedback/`). The bug icon in the top bar and **Settings → Help & Feedback** open
  the design system's panel: current known issues, a bug report or feature request form that
  shows its diagnostics before anything is sent, and a reset of this browser's preferences
  (theme and sidebar; never the operator's data). Reports go to StageZero's public board
  through `codelifter.net/api/feedback`. The browser never holds the token: it posts to
  `POST /api/feedback` and StageZero's server relays it, with the token compiled into the
  build (`FEEDBACK_TOKEN`). A build without one can only copy a report. No email, hostname,
  IP address or token is attached. A report that can't be sent waits in the browser's outbox
  and is retried while someone is signed in; a failed read of known issues says it
  couldn't check, never that there are none. A blank `CodeLifter__SubscriptionsUrl` stops
  the server from contacting the site at all.
- **Crash reports** (`web/src/feedback/CrashScreen.tsx`, `crash.ts`). When a page fails to
  render, the error screen itself asks whether to send a report. It shows all of the report
  first and sends only on **Send report**, through the same relay and outbox. The report has
  the error's type, function names, the bundle's file name with line and column, the version,
  the operating system and the browser's major version. It never has the error's message, a
  URL or a path. Never seen, by design: a tab the browser killed, a page that never loaded, a
  failed event handler or promise that left the page working, and exceptions on the server,
  which stay in its own log with a reference.
- **The API refuses anyone not signed in.** Every `/api/ip`, `/api/dns`, `/api/tunnel` and
  `/api/settings` route answers 401 without the cookie (tested route by route, and that no 401 body carries
  the IP). Only `/api/auth/*` and `/healthz` are open, and `GET /api/auth/session` says
  only whether setup is needed and who is signed in. Every non-GET API call must carry
  `X-Requested-With: StageZero` (`Api/ApiPipeline.cs`), which a cross-site form can't send.
- **The chrome needs a sign-in.** The public-IP chip, the sidebar and the signed-in top bar
  (theme toggle, the email as plain identity text, Sign out, then the settings gear) render only inside the
  signed-in shell; the sign-in, setup and reset pages get a bare top bar (title and theme
  toggle), and never request the IP (tested).
- **Theme.** CodeLifter design system: dark (canonical ink) and light (warm paper) themes,
  StageZero teal accent, Inter + JetBrains Mono bundled in `web/public/fonts`. The top-bar
  toggle swaps a root attribute, which re-skins everything at once; the choice persists per
  browser (`localStorage`, `stagezero.theme`) and is applied before first paint.
- **Errors.** API errors are RFC 9457 problem details. A refused request (validation, not
  found, conflict, Cloudflare refusing a call: 400/404/409/502) carries a message written
  for the operator, which the web app shows as is. Outside Development, an unhandled
  exception is a 500 with a reference (the trace ID) and nothing from the exception; the
  web app shows a calm message with that reference.
- **Health.** `/healthz` (anonymous, status only): Unhealthy if the database can't be
  reached; Degraded — still HTTP 200 — when the public IP hasn't been confirmed for 15
  minutes (an upstream outage a restart wouldn't fix). The image's `HEALTHCHECK` runs
  `dotnet StageZero.dll healthcheck`, which probes the app's own port (from
  `ASPNETCORE_URLS` / `ASPNETCORE_HTTP_PORTS`, default 8080) — the runtime image has no curl.
- **No outside assets.** Every stylesheet, script and font is served by the app; pages make
  no request to a CDN, font service or script kit (checked by a web test; the vendored
  design system's Google Fonts import is deliberately not vendored).
- **Deep links.** Any path that isn't the API or a file gets the web app's `index.html`
  (uncached), so a reload or a bookmark lands on the right screen. An unknown `/api` path
  is a 404 problem, never HTML. A checkout run with `dotnet run` before the web app was
  built answers 503 with how to build it.
- **Serilog** structured logging to console and daily rolling files (31 kept). Debug in
  Development, Information elsewhere; `STAGEZERO_LOG_LEVEL` overrides. ASP.NET Core,
  EF Core and HttpClient log at Warning and above whatever the level, so
  per-request framework chatter never reaches the logs. Password-reset codes are logged at
  Warning, so they show at every level.

**Partial**

- **Home page feature cards are static copy**, not live status. They claim only what
  StageZero does: Cloudflare is the only DNS provider and the only tunnel.

**Removed**

- **The Blazor Server UI and MudBlazor are gone** (2026-10-15). The same screens are now
  the React app in `web/`, on the same URLs; the view models' logic moved to
  `Services/Dns/DnsConfigService.cs`, `Services/Tunnel/TunnelRouteService.cs` and
  `Services/Tunnel/TunnelSetupService.cs`. Two behaviours changed on the way: the Add
  Provider dialog's "enable updates" switch is honoured (it was ignored), and every
  password rule is 8 characters (the account-setup dialog accepted 6).

- **The YARP reverse proxy and Let's Encrypt handling are gone** (PR #7). StageZero no
  longer terminates TLS or routes traffic itself; Cloudflare's edge and `cloudflared` do.
  Anything referring to `ProxyHost`, HSTS fields, port forwarding, or certificate renewal is
  stale.

## Architecture

Three projects and a web app:

- **`StageZero/`** — the ASP.NET Core host. `Api/` holds the HTTP surface: thin minimal-API
  endpoint groups (`AuthEndpoints`, `IpEndpoints`, `DomainEndpoints`, `DnsEndpoints`, `TunnelEndpoints`,
  `StorageEndpoints`, `SettingsEndpoints`, `DatabaseEndpoints`, `FeedbackEndpoints`) that
  bind a request, call a service and shape the response; `Session.cs` (cookie auth and the
  per-request user check); `ApiPipeline.cs` (JSON conventions, the request-header guard,
  `no-store`, problem details); `SpaHosting.cs` (static files and the deep-link fallback).
  Business logic lives in `Services/`; data access in `DataAdapters/` as Reader/Writer
  pairs; EF Core over SQLite. A service throws `UserFacingException` for anything the
  operator should read; anything else is a 500 with a reference.
- **`web/`** — the React 18 + TypeScript (strict) app, built by Vite into
  `StageZero/wwwroot`. `src/api/client.ts` is the only way it talks to the API;
  `src/app/` holds the session, guards, shell and toasts; `src/pages/` the screens. Settings
  (`pages/settings/SettingsPage.tsx`) is wide (80% of the content width) with a section nav on
  the left — Cloudflare, Email, Database, Help & Feedback — showing one section at a time; `?section=` opens one.
  UI is built only from the CodeLifter Design System, vendored verbatim in `src/design/`
  (`npm run design:sync` copies it from the sibling `Platform-Design` checkout, and
  `design:check` fails CI on drift) and imported through `src/ui.ts`. A table row's actions
  sit behind one ⋮ `Menu` (domains, DNS records, tunnel routes, R2 buckets, app credentials), named
  for the row ("Actions for home.example"), with the destructive action last in danger
  colour; it still opens the same confirmation dialog. An action that can't run yet (a
  tunnel route mid-save) is shown disabled, not hidden.
- **`Lifted.BlazorAuth.Basic/`** — the auth library, published to NuGet. StageZero uses its
  `AuthService`, throttle, user store and opt-in extension point; `IAuthService.ResumeAsync`
  (added for this, with a default so other implementers don't break) makes a
  cookie-authenticated user current for one request.
- **`tests/StageZero.Tests/`** — xUnit. Most tests host the real app in memory
  (`WebApplicationFactory`) and call the API through a cookie-keeping client that sends the
  request header (`Infrastructure/TestApi.cs`); every outbound `HttpClient` is answered by a
  fake, and Cloudflare's tunnel and Access APIs can be swapped for in-memory accounts, so
  nothing reaches the network. The web app has its own Vitest suite (`web/src/**/*.test.ts*`)
  against the API faked with MSW.

Files worth opening first:

- `StageZero/Program.cs` — DI registrations, the pipeline, data directory, the
  `healthcheck`, `reset-password` and `copy-to-postgres` commands (all three on the database
  `DatabaseChoice` resolves, the web app's saved choice included);
  `Data/DatabaseSettings.cs` picks SQLite or PostgreSQL; `Data/DatabaseInitializer.cs`
  applies the EF Core migrations (and adopts a pre-migration database once).
- `StageZero/Api/Session.cs` and `StageZero/Api/ApiPipeline.cs` — the trust boundary.
- `web/src/App.tsx`, `web/src/app/guards.tsx`, `web/src/app/Shell.tsx` — routes, who may
  see what, and the signed-in frame.
- `web/src/theme/stagezero.css` — the token dictionary port (see below).
- `StageZero/Services/Tunnel/TunnelSyncService.cs` and
  `StageZero/Services/Access/AccessProvisioningService.cs` — the two services that write to
  Cloudflare on route changes.

**Design system.** `web/src/theme/stagezero.css` is StageZero's port of
`Platform-Standards/design/tokens.md`. On top of the design system's own `--cl-*` tokens it
re-points the accent family to StageZero teal (`#14b8a6` dark, `#0f766e` light; accent text
`#2dd4bf` / `#115e59`; locked in `Platform-Standards/design/app-accents.md`) and the light
canvas to the harness's light-warm paper, which is recorded divergence #1 between the
harness and `Platform-Design`, left unresolved. It is the only file in `web/` that names a
colour (an ESLint rule and a test enforce it).

**Web stack exception.** The platform's web standard is Next.js on Vercel. StageZero has to
run on the operator's own network (it finds their public IP and drives `cloudflared`
there), so its web app is a Vite SPA served by its own API host, one container. Recorded in
`Platform-Standards/architecture/web.md`, alongside Singular's identical exception.

`DataPathService` resolves the app data directory and **detects a container**, returning
`/app-data` inside one and a platform directory otherwise.

## Data and state

**Email addresses ignore case.** `Users.Email` is `NOCASE` on SQLite (ASCII letters) and
`citext` on PostgreSQL (`ApplicationDbContext`, `PostgresApplicationDbContext`), so
`a@example.com` and `A@Example.com` are one account, sign-in matches either, and the address
keeps the case it was typed in. The `CaseInsensitiveEmail` migration refuses to run, and
startup stops naming them, if two accounts already differ only in case: picking one would
delete the other (`DatabaseInitializer`). A PostgreSQL user must be able to add the citext
extension (the database's owner can; it is a trusted extension), which *Test connection* checks.

Under the resolved app data directory (`/app-data` in a container; `~/.config/stagezero`
on Linux, `%APPDATA%\StageZero` on Windows, `~/Library/Application Support/StageZero` on
macOS): `stagezero.db` (SQLite), `logs/`, and the Data Protection keyring (`dp-keys/`;
an older install's `keys/` ring is copied in on first start, `Services/DataProtectionKeys.cs`).

The database is SQLite (`stagezero.db` in the data directory) unless one is chosen
(`Data/DatabaseChoice.cs`): `STAGEZERO_DB_PROVIDER=postgres` and `STAGEZERO_DB_CONNECTION`
first (`Data/DatabaseSettings.cs`; a misspelt provider or a missing connection string stops
startup), else a PostgreSQL database chosen in the web app and saved in `database.json` in the
data directory, its connection string encrypted with the Data Protection ring. A saved choice
that can't be read or decrypted stops startup rather than falling back to the stale SQLite
file. The web app's choice is made on the first-run page (`/api/setup/database/*`, open only
while no user exists) or in **Settings → Database** (`/api/settings/database/*`,
`Services/Database/DatabaseSwitchService.cs`; the Settings card first asks SQLite or
PostgreSQL and shows the PostgreSQL steps only once PostgreSQL is picked): *Test* connects and reports the version,
whether the user can create tables, and whether any StageZero table already has a row;
*Copy and switch* runs the same copy as `copy-to-postgres` into an empty database only, saves
the choice after the copy commits, and stops the host (`IAppRestarter`) so the container's
restart policy brings it back on PostgreSQL. One way: on PostgreSQL, or with the variables
set, the card is read-only, and the SQLite file is kept untouched as the recovery path
(delete `database.json`). The intended server is the platform Infra stack, outside
StageZero's compose project; `docker-compose.postgres.yml`, which runs one inside it, is for
CI and trials. Each provider has its own migrations: SQLite's in `Data/Migrations/`, PostgreSQL's
in `Data/Migrations/Postgres/`, carried by `PostgresApplicationDbContext` so EF keeps them
apart, and the app still resolves `ApplicationDbContext` everywhere. On PostgreSQL every
`DateTime` is written as UTC (timestamptz refuses an unmarked one), and the data directory
is still required: it holds the logs and the Data Protection keys. `StageZero
copy-to-postgres` (`Services/Cli/CopyToPostgresCommand.cs`) moves an install: it migrates
the SQLite file, refuses a PostgreSQL database that already has data, copies every table
with its ids in one transaction, and moves the identity sequences past them; the SQLite
file is only read. The test suite runs on both: `STAGEZERO_TEST_POSTGRES` gives each
in-process app test its own throwaway PostgreSQL database, and CI's `api` job runs once per
provider.

**Finding or creating a PostgreSQL** (`Services/Database/PostgresDiscovery.cs`,
`PostgresProvisioner.cs`, `Services/Database/Docker/`; Settings only, never the first-run
page, since creating drives the Docker engine). *Look for PostgreSQL on this machine* probes
the standard ports 5432–5439 — from a container that is `host.docker.internal` (mapped by
the compose files), plus the names `stagezero-postgres` and `postgres` — with a throwaway
login: a server that answers at all, even refusing the password, is listed with *Use this
server*, which fills in host and port. It also reports whether Docker is reachable and
whether StageZero's own container already exists. Docker is the engine API over its Unix
socket (`DockerApi`, no CLI, no package); the path comes from `DOCKER_HOST`, else the Docker
CLI's current context, else the well-known desktop-engine paths (`DockerEndpoint`). In a
container it exists only when `docker-compose.provision.yml` mounted it, and when the
mounted socket belongs to a group the app user lacks, the page names the group to set as
`DOCKER_GID`. *Create a new container* takes a port (the first standard one nothing answers
on is suggested), an admin password for the `postgres` superuser, a separate password for
the `stagezero` role, a backups folder (default `<data dir>/backups`) and whether to publish
the port beyond 127.0.0.1. It pulls `postgres:18-alpine`, creates `stagezero-postgres` with
the data in `<data dir>/postgres` and the backups folder as bind mounts (host paths found
by inspecting StageZero's own container's `/app-data` mount, so no compose command owns
them), joins it to the stack's network, publishes the port, sets `restart: unless-stopped`,
starts it with a random bootstrap superuser password, waits for it, then replaces that
password with the operator's over the wire, creates the role and the database it owns, and
returns host, port, database and role, never a password. The form is filled in with the
StageZero password the browser still holds and tested; the admin password exists only in
PostgreSQL from then on, and the card tells the operator to record both before the button
enables. A step that fails after the container exists removes the container and leaves the
folders; a data folder that already holds a cluster (an earlier container's) is refused up
front, since the image would start that cluster with its own passwords, and a server that
comes up but refuses the bootstrap password fails at once rather than after the 90-second
wait. Passwords must be printable ASCII without spaces, `;`, quotes or backslashes, at
least 12 characters, and different from each other; the form checks the same rules field by
field when *Create* is pressed, shows an indeterminate progress bar while the container is
built, and puts the server's refusal beside the button. The Docker-gated test
(`STAGEZERO_TEST_DOCKER`, set on CI's Linux leg) creates a real container and proves the
bootstrap password is refused over the published port.

The SQLite schema is EF Core migrations (`Data/Migrations/`), applied at startup; a database from
before migrations existed is adopted once (`DatabaseInitializer`, `LegacyDatabaseAdopter`)
and then migrated like any other. So is one migrated by the retired pre-#18 migration set
(a history naming none of today's migrations): it is adopted at
`CaseInsensitiveEmail`, the last one whose changes that set already made, and the later ones run. Either way the original is kept beside it
as `stagezero.db.pre-migrations-<ts>.bak`. The one Cloudflare API token (`CloudflareCredentials`,
single row) is encrypted with ASP.NET Data Protection (`Services/CloudflareTokenProtector.cs`)
before it reaches the database — a plaintext token from an older install is encrypted on first
start (`CloudflareTokenStore`) — and losing the keyring makes it undecryptable, which Settings
reports. Installs from before 2026-10-25 kept a token per DNS provider and one on the tunnel;
the `SingleCloudflareCredential` migration keeps the tunnel's (with its account), else the first
enabled provider's, then drops the per-provider and tunnel token columns and the tunnel's
account column. Its `Down` hands the token back to the tunnel and every provider. `TunnelPerDomain`
(2027-01) gives every existing route the one tunnel's zone, so an upgraded install pushes exactly
the rules it did before, and drops tunnel rows that were never in use. Access service-token client secrets are never persisted. The theme choice
the sidebar's collapsed state and the selected domain live in the browser's `localStorage`
(`stagezero.theme`, `stagezero.sidebar`, `stagezero.domain`), not on the server, and so do feedback and crash reports waiting to be
sent (`stagezero.feedback.outbox`). The session is a cookie holding the user id and a
credentials stamp, encrypted with the same key ring; no session state is kept server-side.

## External services

Cloudflare (DNS, Tunnel, Access, R2), a public-IP lookup, codelifter.net (install registration,
optional email signups, and feedback and crash reports), NuGet.org and GitHub Packages for the library, and codelifter.net for release
notes. Canonical inventory: [`SERVICES.md`](../SERVICES.md).

## Platform matrix

| Target | Ships | Format | Verified |
|---|---|---|---|
| Container | ✅ | `StageZero/Dockerfile` (`web` → `build` → `release` stages, plus `debug`: `dotnet watch` + `vsdbg`; release non-root with `HEALTHCHECK`; plain HTTP on 8080), `docker-compose.yml` (release, :5100, optional `cloudflared` sidecar) and `docker-compose.debug.yml` (debug: API with hot reload on :5200 and the Vite dev server on :5173, source mounted, data kept apart from the release instance's) | ✅ macOS, 2026-10-15: both images built from clean; release came up healthy, served the app on a deep link, refused an anonymous API call, completed setup and sign-in over plain HTTP with the cookie honoured; debug served the app on :5200 and the Vite proxy on :5173, a `.cs` edit on the host was picked up by `dotnet watch` and a `.tsx` edit hot-reloaded in Vite, and the 57 web tests pass inside the web container. CI builds both images and validates both compose files on every push |
| Any .NET 10 host | ✅ | `dotnet run` + `npm run build` / published output | ✅ Linux, 2026-10-15: build (0 warnings), 222 xUnit + 57 Vitest tests, lint and strict typecheck clean, and a Chromium walkthrough of the built app: fresh install → setup (validation) → wrong password → sign in → reload keeps the session → IP Monitor, DNS (add-provider dialog), Tunnel Routes, route editor (owner-email default, mode switching), save refused before tunnel setup, Tunnel Setup, light theme persists across reload, sign out → deep link → sign in returns to it, phone width without horizontal scroll. Cloudflare itself was not reachable from the test machine, so no live DNS or tunnel write was made |
| NuGet | ✅ | `Lifted.BlazorAuth.Basic`, versioned from `basicauth-v*` tags | ✅ local pack, 2026-09-26; tag-version script exercised against a scratch repo, 2026-10-17 (no CI run of the new workflow yet) |

Onboarding: [OnboardWeb.md](OnboardWeb.md) (build and run from source) and
[OnboardDocker.md](OnboardDocker.md). Operating it: [USAGE_GUIDE.md](USAGE_GUIDE.md) (the app
end to end) and [CLOUDFLARE_TOKENS.md](CLOUDFLARE_TOKENS.md) (every Cloudflare credential and
the token permissions each feature needs). This repo is **public**, so its CI stays on
GitHub-hosted runners.

## Known gaps

- **Feedback can't be sent yet.** `stagezero` has to be registered on codelifter.net and its
  token stored as `FEEDBACK_TOKEN` in `APP-StageZero/ci`. Until then builds warn, and Help &
  Feedback and the crash screen can only copy a report.
- **The feedback form's first step promises more than it attaches.** The design system's
  `FeedbackWidget` says an account and a screenshot are attached; StageZero sends neither,
  and the review step shows what is really sent. The wording belongs in Platform-Design.
- **The first-run database test reaches any host.** Until the admin exists, anyone who can
  open the install can make it try a PostgreSQL connection to a host and port of their
  choosing (`/api/setup/database/test`), and point it at a database. That is the same trust
  the first-run page already extends (whoever arrives first becomes the admin); it closes
  for good once a user exists. Expose a fresh install only on a network you trust.
- **A switch drops what is written during its last second.** The copy runs while the app
  keeps working, so an IP check recorded between the copy committing and the restart stays
  in the SQLite file only. Nothing an operator enters is affected (they are on the page
  that is waiting for the restart).
- **The library's release notes share StageZero's thread.** Both products push to the
  site as app `stagezero`, so library versions (`0.9.74-pre` onwards) and app versions land
  in one Release Notes thread, and a PR that touches both appears in both notes. Separating
  them needs a second app id on codelifter.net and its own token.
- **The library has no test project.** Its services are exercised through the app's suite
  (`build.yml`, `api`), but nothing tests the package on its own before it publishes.
- **`RELEASE_DEPLOY_KEY` is not set yet.** `main`'s ruleset requires a pull request, so the
  release job pushes its README commit with this deploy key ([SERVICES.md](../SERVICES.md)).
  Until it is in `APP-StageZero/ci`, releases publish without their README row, with a warning. `v0.0.1-pre`
  to `v0.0.4-pre` were tagged without a GitHub Release, before this was fixed.
- **The Docker Hub mirror is not configured yet.** Until `DOCKERHUB_USERNAME`,
  `DOCKERHUB_TOKEN` and `DOCKERHUB_IMAGE` are in `APP-StageZero/ci`, images go to GHCR only, with a warning.
  The GHCR package also has to be made public once, after its first push.
- **`NUGET_API_KEY` is not set.** The NuGet.org push is skipped with a warning; the package
  still reaches GitHub Packages. See [NUGET_PUBLISHING.md](NUGET_PUBLISHING.md).
- **The brand marks are still the pre-accent green.** `Assets/svg/*` draw the mark in
  `#34d399` — the platform's *success* status hue — and were never updated when the teal
  accent was locked. They need re-cutting in the icon design project.
- **Platform-Design has no `--cl-app-stagezero`.** The design system's per-app accent block
  doesn't list StageZero; the accent is locked only in the harness table for now.
- **There is no second factor.** The release audit decided against TOTP for this release
  (local-only sign-in on a home network is the accepted model for now). Sessions now live
  in a cookie, which the audit had also deferred; that was needed for an API anyway.
- **Not published anywhere yet.** CI (`build.yml`) builds and tests the API, the web app and
  the container on every push, but nothing releases the app or pushes an image (audit items
  1.5 and 1.6); the install path is clone and build.
- **`Notice` predates the design system's `Alert`.** `web/src/components/Notice.tsx` composes
  Card + StatusDot for the info/warning/error notices the screens need. `Alert` now exists
  and is vendored (the crash screen uses it), and should replace `Notice`. Three smaller
  design-system issues surfaced too, worked around in StageZero without editing the
  vendored files: `StatusDot` without a label renders as a sizeless inline span (Notice
  wraps it in a flex box); `Switch` accepts no label or `aria-label` (StageZero wraps each
  in a `<label>`); and `Input`'s accessible name includes its hint text, because the hint
  sits inside the `<label>`. All four are in `Platform-Standards/FOLLOWUPS.md`.
- **The library still ships Blazor components StageZero doesn't use.** The app references
  `Lifted.BlazorAuth.Basic` for its services only, which brings MudBlazor in transitively.
  Splitting the services into their own package is the clean fix; it changes the published
  package, so it is left for its own change.
- **The Access permission name is not settled in the app.** StageZero writes Access
  applications *and* account-level reusable policies, so the docs and the Settings page ask
  for Cloudflare's *Access: Apps and Policies → Edit*. The pre-check's error message still
  says "Access: Apps Edit", and the pre-check
  (`CloudflareAccessService.CheckPermissionsAsync`) probes only `/access/apps` and
  `/access/service_tokens`, never `/access/policies`. Whether *Access: Apps → Edit* alone
  can write reusable policies has not been tested against a live account.
- **Settings can't prove Edit rights.** Cloudflare has no "what may this token do" call, and
  the probes are read-only so a check never changes anything: DNS → Edit, Tunnel → Edit and
  the Access rows show *Granted* when the matching list call succeeds. A Read-only grant
  passes and fails on the first write, with Cloudflare's own error.
- **Settings has no "revoke at Cloudflare".** Remove only forgets the token; deleting it
  needs the dashboard, because a token can only delete itself with the *API Tokens* permission,
  which StageZero deliberately doesn't ask for.
