# Contributing to StageZero

StageZero is free forever and MIT licensed. There are two good ways to make it do what you
need: propose a change here, or fork it.

## Propose a feature or report a bug

- The [StageZero board](https://codelifter.net/feedback/stagezero), where people vote on
  requests (adding or voting needs a free account there), or
- [GitHub Issues](https://github.com/CodeLifter-Platform/StageZero/issues).

Say what you are trying to do and what you do today instead. That helps more than a design.
Never paste a Cloudflare token, a service-token secret or a log that contains one.

## Send a pull request

1. For anything bigger than a fix, open an issue first so nobody builds the wrong thing.
2. Build and run from source: [README](README.md#building-from-source).
3. Run what CI runs:

   ```bash
   dotnet test tests/StageZero.Tests
   cd web && npm run lint && npm run typecheck && npm test
   ```

4. A change to what the app does updates `..Documentation/LivingSpec.md` in the same commit.
   Files in `web/src/design` are copies from the CodeLifter Design System; please don't edit
   them.

## Fork it for another provider

Cloudflare is the only provider StageZero supports, and there is no plugin system: a fork for
another provider changes code. The provider code is grouped by service, and each group sits
behind an interface registered in `StageZero/Program.cs`.

| To replace | Start with | Interface |
|---|---|---|
| DNS | `StageZero/Services/Dns/CloudflareDnsService.cs` | `ICloudflareService` |
| Object storage: buckets and domains | `StageZero/Services/Storage/CloudflareR2Service.cs` | `ICloudflareR2Service` |
| Object storage: files | `StageZero/Services/Storage/R2ObjectStore.cs` (S3 API) | `IR2ObjectStore` |
| Per-app storage credentials | `StageZero/Services/Storage/CloudflareAccountTokenService.cs` | `ICloudflareAccountTokenService` |
| Tunnel | `StageZero/Services/Tunnel/CloudflareTunnelService.cs` | `ICloudflareTunnelService` |
| Sign-in in front of a hostname | `StageZero/Services/Access/CloudflareAccessService.cs` | `ICloudflareAccessService` |
| The saved API token and its permission checks | `StageZero/Services/Cloudflare/` | `ICloudflareCredentialService`, `ICloudflareAccountService` |

The interfaces were written for Cloudflare, so some of their types and names are
Cloudflare's (zones, account ids), and the web app's Settings and setup pages use its words
too. Expect to rename as you go. DNS is the smallest place to begin: three methods. Finding
your public IP (`Services/IpMonitoring/`) doesn't depend on your DNS provider, though one of
the three services it asks is Cloudflare's.

To send a new service-token secret to your vault, you don't need to change any of that:
implement `IAccessSecretSink` and register it in `Program.cs`.

Two things to change in a fork you share:

- Set `CodeLifter__SubscriptionsUrl=` to blank, so your users' installs don't register with
  codelifter.net.
- Keep the copyright and licence notice from [LICENSE](LICENSE). That is all the MIT licence
  asks.
