# Services

Every external service this application depends on and where it's managed. Update this
file in the same change that adds, removes, or reconfigures a service. Platform-wide
map: `Platform-Standards/services/registry.md` (sibling repo,
github.com/CodeLifter-Platform/Platform-Standards).

Last reviewed: 2026-12-28.

## 1Password (CI values)

- **Usage:** Every value CI needs that isn't the workflow's own `GITHUB_TOKEN` is a field of
  the item `ci` in the vault `APP-StageZero`, read at run time by
  `.github/actions/op-load` (a copy of `Platform-Standards/actions/op-load`: this repo is
  public and cannot use actions from the private standards repo). The field label is the
  env var's name: `RELEASE_DEPLOY_KEY`, `DOCKERHUB_USERNAME` (plain), `DOCKERHUB_TOKEN`,
  `DOCKERHUB_IMAGE` (plain), `NUGET_API_KEY`, `RELEASE_NOTES_TOKEN`,
  `FEEDBACK_TOKEN`.
- **Managed at:** the repo's one GitHub secret, `OP_SA_APP`: the token of service account
  `SA-APP-StageZero`, read-only on `APP-StageZero`. StageZero never signs, so it never reads
  the org's `OP_SA_ORGANIZATION`. Standard: `Platform-Standards/services/secrets.md`.
- **Fails soft:** a fork PR has no `OP_SA_APP`; the step warns, loads nothing, and every push
  is skipped with a warning. Every field here is loaded optional, so a missing one warns.

## PostgreSQL (optional database)

- **Usage:** Where the data goes instead of the SQLite file, when chosen in the web app
  (Settings → Database, or the first-run page; saved encrypted in `database.json` in the data
  directory) or by `STAGEZERO_DB_PROVIDER=postgres` (`StageZero/Data/DatabaseChoice.cs`,
  `DatabaseSettings.cs`; migrations in `StageZero/Data/Migrations/Postgres/`). SQLite stays
  the default.
- **Managed at:** The operator's own server outside StageZero's stack: for a CodeLifter
  install, the platform Infra stack, with a `stagezero` role and database from
  `Infra/tools/create-app-db.sh prod stagezero` and the password in 1Password as
  `stagezero — INFRA_POSTGRES_PASSWORD`. `docker-compose.postgres.yml` runs one inside the
  stack for CI and trials only. The password is never logged or returned by the API.

## GitHub Container Registry (image publishing)

- **Usage:** Every merge into `main` and every release button pushes the multi-arch image to
  `ghcr.io/codelifter-platform/stagezero` (`.github/workflows/build.yml`, `publish`), signed
  with cosign (keyless, Sigstore) and with a provenance attestation.
- **Managed at:** The CodeLifter-Platform GitHub org's Packages. Authenticates with the
  workflow's own `GITHUB_TOKEN`; no secret to keep. The package must be public (set once,
  after the first push, in the package's settings).

## GitHub release deploy key (release commit to main)

- **Usage:** The `release` job in `.github/workflows/build.yml` pushes the README row's
  `chore: release` commit and the version tag to `main` over SSH, in one atomic push.
  `main`'s ruleset requires a pull request, and the workflow's `GITHUB_TOKEN` can't bypass
  it; the deploy key is the ruleset's bypass actor.
- **Managed at:** Repo **Settings → Deploy keys** (`release (build.yml)`, write access), the
  `RELEASE_DEPLOY_KEY` field of `APP-StageZero/ci` (the private half), and the `DeployKey`
  bypass actor on the **Protect Main** ruleset.
- **Fails soft:** no key means a warning annotation and a tag-only release. The GitHub
  Release is still published, without its README row. A key that is set but no longer works
  fails the release, and the atomic push means the tag isn't pushed either.

## Docker Hub (image mirror)

- **Usage:** The same image and tags, mirrored for people who look on Docker Hub. Skipped
  with a warning until configured.
- **Managed at:** A Docker Hub organisation. Fields of `APP-StageZero/ci`:
  `DOCKERHUB_USERNAME` (plain), `DOCKERHUB_TOKEN` (an access token with read/write, never
  the account password) and `DOCKERHUB_IMAGE` (plain, e.g. `codelifter/stagezero`); all
  three, or GHCR only with a warning. Docker's Sponsored Open
  Source program lifts the anonymous pull limit.

## Cloudflare (DNS provider)

- **Usage:** The DNS provider StageZero drives for dynamic DNS updates
  (`StageZero/Models/DnsProvider.cs`, DNS config UI).
- **Managed at:** End-user Cloudflare accounts. One API token, supplied on the Settings
  page and stored encrypted, serves DNS, Tunnel and Access.

## Public IP lookup (Cloudflare trace, ipify, AWS checkip)

- **Usage:** Every IP check asks all three for this network's public IPv4 address and
  acts only when two agree (`StageZero/Services/IpMonitoring/PublicIpResolver.cs`):
  `https://1.1.1.1/cdn-cgi/trace`, `https://api.ipify.org`,
  `https://checkip.amazonaws.com`.
- **Managed at:** Nothing to manage — public, unauthenticated, no account or key. Any one
  can be down or wrong without effect; if fewer than two answer, the check is skipped.

## Cloudflare Tunnel (public ingress)

- **Usage:** The edge layer StageZero publishes services through. The app manages
  tunnels and their ingress rules via the `cfd_tunnel` API
  (`StageZero/Services/Tunnel/CloudflareTunnelService.cs`) and writes proxied
  CNAMEs into the zone. Replaced the in-app YARP reverse proxy and Let's Encrypt
  certificate issuance, which are no longer needed — Cloudflare terminates TLS.
- **Managed at:** End-user Cloudflare accounts. The API token is the one saved on the
  Settings page; the connector token is installed on the host as a `cloudflared` service.
- **Detail:** [..Documentation/CLOUDFLARE_TUNNEL_SETUP.md](..Documentation/CLOUDFLARE_TUNNEL_SETUP.md).

## Cloudflare Access (Zero Trust)

- **Usage:** Every hostname StageZero publishes gets an Access application and policy;
  `service_token` routes also get a minted service token
  (`StageZero/Services/Access/CloudflareAccessService.cs`).
- **Managed at:** End-user Cloudflare accounts, same API token as DNS and Tunnel, plus the
  account-scoped Access permissions. Service-token client secrets are shown once and never
  stored.
- **Detail:** [..Documentation/CLOUDFLARE_ACCESS_SETUP.md](..Documentation/CLOUDFLARE_ACCESS_SETUP.md).

## Cloudflare R2 (object storage: buckets, their domains, their objects, per-app credentials)

- **Usage:** The **Storage** page lists, creates and deletes R2 buckets on the account and
  manages the hostnames in front of each: the r2.dev public address (on or off) and custom
  domains in the account's zones (`StageZero/Services/Storage/CloudflareR2Service.cs`,
  `StorageService.cs`, `Api/StorageEndpoints.cs`). Its **Files** tab lists, uploads, downloads
  (ten-minute presigned links) and deletes objects over R2's **S3-compatible API**
  (`R2ObjectStore.cs`, AWSSDK.S3, `https://<account>.r2.cloudflarestorage.com` or the `eu` /
  `fedramp` host) with credentials derived on the server from the saved token (access key =
  token id, secret = SHA-256 of the value). **App credentials** mints, rolls and revokes
  account-owned API tokens scoped to buckets (`CloudflareAccountTokenService.cs`,
  `/accounts/{id}/tokens`); their secrets are in exactly one response and are never stored.
- **Managed at:** End-user Cloudflare accounts, the same API token as DNS, Tunnel and Access,
  plus the account-scoped **Workers R2 Storage → Edit** and **API Tokens → Edit**
  permissions. A custom domain is only attached in a zone the token can see; Cloudflare writes
  its DNS record and certificate.

## ipify (public IP lookup)

- **Usage:** `IpMonitorService` reads the host's public IP from `https://api.ipify.org`
  on every poll. No account, no key.
- **Managed at:** Nothing to manage; if it is unreachable, IP checks fail and DNS is left
  as it is.

## NuGet.org and GitHub Packages (package publishing)

- **Usage:** CI publishes the `Lifted.BlazorAuth.Basic` package to both on merges into
  `main` that change `Lifted.BlazorAuth.Basic/` (a pre-release), and from the RELEASE
  BASICAUTH button (a release).
- **Managed at:** nuget.org (the `NUGET_API_KEY` field of `APP-StageZero/ci`, not yet set); GitHub Packages
  uses the workflow's `GITHUB_TOKEN`.
- **Detail:** [..Documentation/NUGET_PUBLISHING.md](..Documentation/NUGET_PUBLISHING.md).

## codelifter.net (install registration, optional email signups)

- **Usage:** Two calls, both to the site named by `CodeLifter__SubscriptionsUrl`.
  - **Registration** at first run, unless the operator unticks *Register this install
    with codelifter.net*: `POST https://codelifter.net/api/app-users/register` with the
    admin email, the app id `stagezero` and the version
    (`StageZero/Services/CodeLifter/CodeLifterRegistration.cs`). It records who runs
    StageZero, subscribes nobody and makes the site send nothing. Best-effort: a failure
    never fails setup.
  - **Email signups** on Settings → Email from CodeLifter: the newsletter and StageZero
    updates, each its own `POST https://codelifter.net/api/subscriptions` for the
    signed-in address (`CodeLifterSubscriptions.cs`). The site sends one double-opt-in
    confirmation email per request; nothing is subscribed until it is clicked.
  - **Manage email preferences** on the same card: `POST
    https://codelifter.net/api/subscriptions/manage-link` with the signed-in address
    (`CodeLifterManageLink.cs`). The site emails a one-hour link to
    `codelifter.net/newsletter/manage`, where each list switches on or off. StageZero
    stores no credential for it.
  - No token on any of them: both endpoints are public by design and rate-limited on the site.
- **Managed at:** codelifter.net (CodeLifter.Net repo, `NEWSLETTER.md` → App users, In-app
  subscriptions and Managing lists from an emailed link). The app id must exist in the site's `apps` registry. A blank
  `CodeLifter__SubscriptionsUrl` switches both off, and the feedback API below with them.

## Feedback API (codelifter.net)

- **Usage:** Help & Feedback and crash reports. StageZero's server relays each report to
  `POST https://codelifter.net/api/feedback` as app `stagezero`, and reads the known issues
  from the same site without a token (`StageZero/Services/Feedback/FeedbackRelay.cs`). Only
  what a signed-in person chose to send leaves the install.
- **Managed at:** the `FEEDBACK_TOKEN` field of `APP-StageZero/ci`, this app's own token,
  minted on the site once `stagezero` is registered there. `build.yml` passes it to the image
  build as a BuildKit secret and it is compiled into `StageZero.dll`. The image is public, so
  the token can be extracted, as from any shipped app: it can only file StageZero feedback.
  Rotate it by minting a new one and releasing.
- **Fails soft:** no token means a warning annotation and a build that can only copy a report.
- **Detail:** `Platform-Standards/process/feedback.md`.

## Release notes API (codelifter.net)

- **Usage:** `.github/workflows/release-notes.yml` pushes the pull requests each release
  shipped to `POST https://codelifter.net/api/releases` as app `stagezero`. The site curates
  them into a user-facing feature list and posts the note into StageZero's **Release Notes**
  thread in the forum. Nothing here writes release notes by hand.
- **Managed at:** the `RELEASE_NOTES_TOKEN` field of `APP-StageZero/ci` — this app's own
  push token, minted on the site with `npm run release-tokens -- mint stagezero`. Not an org
  value: a token only ever writes one app's
  notes.
- **Fails soft:** no token, or an API that is down, produces a warning annotation, never a
  failed release.
- **Detail:** `Platform-Standards/process/release-notes.md`.
