using StageZero.DataAdapters.TunnelConfigs;
using StageZero.DataAdapters.TunnelRoutes;
using StageZero.Models;
using StageZero.Services.Access;
using StageZero.Services.Cloudflare;

namespace StageZero.Services.Tunnel;

// ═══════════════════════════════════════════════════════════════
// INTERFACE
// ═══════════════════════════════════════════════════════════════

/// <summary>
/// Pushes the local TunnelRoute table to Cloudflare: ingress rules on the tunnel,
/// plus the proxied CNAME for each hostname. All route mutations go through here so
/// Cloudflare and the database never drift.
/// </summary>
public interface ITunnelSyncService
{
    /// <summary>
    /// A domain's tunnel with the Settings page's token decrypted and its account, or null if
    /// setup has not run for that domain or no usable token with an account is saved. With no
    /// domain named, the first one set up: enough for what is the account's and not a domain's,
    /// such as identity providers and service tokens.
    /// </summary>
    Task<ResolvedTunnelConfig?> GetResolvedConfigAsync(string? zoneId = null);

    /// <summary>
    /// Pushes the ingress rules of the domain's tunnel: the enabled routes of every domain
    /// that publishes through it, since Cloudflare replaces the whole set on each push.
    /// </summary>
    Task SyncDomainAsync(string? zoneId);

    /// <summary>
    /// Syncs ingress, ensures the hostname's CNAME points at the tunnel, and provisions
    /// Cloudflare Access for it.
    ///
    /// If Access setup fails the route is rolled back rather than left publicly reachable
    /// with no policy, and the call throws.
    /// </summary>
    Task<RouteSyncResult> SyncRouteAsync(TunnelRoute route);

    /// <summary>
    /// Syncs ingress, removes the hostname's CNAME, and tears down its Access application
    /// and policies. Returns what teardown removed and what it deliberately left behind.
    /// </summary>
    Task<AccessTeardownResult> RemoveRouteAsync(TunnelRoute route);
}

// ═══════════════════════════════════════════════════════════════
// DTOs
// ═══════════════════════════════════════════════════════════════

/// <summary>
/// What one route sync produced. Carries the Access result so a caller can show a freshly
/// minted service token secret, which Cloudflare returns only once.
/// </summary>
public class RouteSyncResult
{
    public AccessProvisionResult? Access { get; set; }
}

public class ResolvedTunnelConfig
{
    public string AccountId { get; set; } = string.Empty;
    public string ZoneId { get; set; } = string.Empty;
    public string? ZoneName { get; set; }
    public string ApiToken { get; set; } = string.Empty;
    public string TunnelId { get; set; } = string.Empty;
    public string? TunnelName { get; set; }
}

// ═══════════════════════════════════════════════════════════════
// CUSTOM EXCEPTION
// ═══════════════════════════════════════════════════════════════

public class TunnelNotConfiguredException : Exception
{
    public TunnelNotConfiguredException(string message) : base(message) { }
}

// ═══════════════════════════════════════════════════════════════
// IMPLEMENTATION
// ═══════════════════════════════════════════════════════════════

public class TunnelSyncService : ITunnelSyncService
{
    private readonly ILogger<TunnelSyncService> _logger;
    private readonly ITunnelConfigReader _configReader;
    private readonly ITunnelRouteReader _routeReader;
    private readonly ITunnelRouteWriter _routeWriter;
    private readonly ICloudflareTunnelService _tunnelService;
    private readonly ICloudflareCredentialService _credentials;
    private readonly IAccessProvisioningService _accessProvisioning;

    public TunnelSyncService(
        ILogger<TunnelSyncService> logger,
        ITunnelConfigReader configReader,
        ITunnelRouteReader routeReader,
        ITunnelRouteWriter routeWriter,
        ICloudflareTunnelService tunnelService,
        ICloudflareCredentialService credentials,
        IAccessProvisioningService accessProvisioning)
    {
        _logger = logger;
        _configReader = configReader;
        _routeReader = routeReader;
        _routeWriter = routeWriter;
        _tunnelService = tunnelService;
        _credentials = credentials;
        _accessProvisioning = accessProvisioning;
    }

    public async Task<ResolvedTunnelConfig?> GetResolvedConfigAsync(string? zoneId = null)
    {
        var config = zoneId is null
            ? (await _configReader.GetAllAsync()).FirstOrDefault()
            : await _configReader.GetByZoneAsync(zoneId);
        if (config is null)
        {
            return null;
        }

        var credentials = await _credentials.ResolveAsync();
        if (credentials?.AccountId is null)
        {
            return null;
        }

        return new ResolvedTunnelConfig
        {
            AccountId = credentials.AccountId,
            ZoneId = config.CloudflareZoneId!,
            ZoneName = config.CloudflareZoneName,
            ApiToken = credentials.ApiToken,
            TunnelId = config.TunnelId!,
            TunnelName = config.TunnelName
        };
    }

    public async Task SyncDomainAsync(string? zoneId)
    {
        var config = await RequireConfigAsync(zoneId);
        await PushIngressAsync(config);
    }

    public async Task<RouteSyncResult> SyncRouteAsync(TunnelRoute route)
    {
        var config = await RequireConfigAsync(route.CloudflareZoneId);

        // Ingress first: if the CNAME resolved before the rule existed, requests
        // would hit the catch-all 404 until the next sync.
        await PushIngressAsync(config);
        await _tunnelService.EnsureCnameAsync(config.ApiToken, config.ZoneId, route.DomainName, config.TunnelId);

        _logger.LogInformation("Synced tunnel route {DomainName} -> {ForwardUrl}",
            route.DomainName, route.ForwardUrl);

        // Access comes last because it needs the hostname to exist, which means a failure
        // here would otherwise leave the hostname live with nothing in front of it.
        var result = new RouteSyncResult();

        try
        {
            result.Access = await _accessProvisioning.ProvisionAsync(config, route);
        }
        catch (Exception ex)
        {
            await RollBackRouteAsync(config, route, ex);
        }

        return result;
    }

    /// <summary>
    /// Undoes the DNS and ingress work for a route whose Access setup failed, so the
    /// hostname is not reachable without a policy, then rethrows with what happened.
    ///
    /// The codebase had no rollback pattern before this, so it is the simplest correct one:
    /// disable the route, re-push ingress without it, and delete its CNAME. Disabling is
    /// what keeps the next unrelated sync from silently republishing the hostname.
    /// </summary>
    private async Task RollBackRouteAsync(ResolvedTunnelConfig config, TunnelRoute route, Exception cause)
    {
        _logger.LogError(cause,
            "Cloudflare Access setup failed for {DomainName}; rolling the route back", route.DomainName);

        try
        {
            route.IsEnabled = false;
            await _routeWriter.UpdateAsync(route);

            await PushIngressAsync(config);
            await _tunnelService.RemoveCnameAsync(config.ApiToken, config.ZoneId, route.DomainName);

            _logger.LogWarning(
                "Rolled back {DomainName}: the route is disabled and its DNS record is removed",
                route.DomainName);

            throw new AccessProvisioningException(
                $"Cloudflare Access setup failed for {route.DomainName}: {cause.Message} "
                + "The route has been disabled and its DNS record removed, so the hostname is not "
                + "publicly reachable without a policy. Fix the Access settings and save again.",
                cause);
        }
        catch (AccessProvisioningException)
        {
            throw;
        }
        catch (Exception rollbackFailure)
        {
            // Both the Access setup and the undo failed. Say so as loudly as possible:
            // the hostname may be serving traffic with no policy in front of it.
            _logger.LogCritical(rollbackFailure,
                "Rollback failed for {DomainName} after Access setup failed. The hostname may still "
                + "be publicly reachable with no Access policy", route.DomainName);

            throw new AccessProvisioningException(
                $"Cloudflare Access setup failed for {route.DomainName} ({cause.Message}) and the "
                + $"rollback also failed ({rollbackFailure.Message}). The hostname may still be "
                + "publicly reachable with no Access policy — remove its DNS record in Cloudflare now.",
                cause);
        }
    }

    public async Task<AccessTeardownResult> RemoveRouteAsync(TunnelRoute route)
    {
        var config = await RequireConfigAsync(route.CloudflareZoneId);

        // Take the hostname down first. Access teardown reports problems rather than
        // throwing, so the ordering means a cleanup failure can never leave a hostname
        // reachable — at worst it leaves an unused application that denies everything.
        await PushIngressAsync(config);
        await _tunnelService.RemoveCnameAsync(config.ApiToken, config.ZoneId, route.DomainName);

        var teardown = await _accessProvisioning.TeardownAsync(config, route);

        _logger.LogInformation("Removed tunnel route {DomainName}", route.DomainName);

        return teardown;
    }

    private async Task PushIngressAsync(ResolvedTunnelConfig config)
    {
        // Domains can share a tunnel, and a push replaces every rule on it: leaving one
        // domain's routes out would take that domain down.
        var domains = (await _configReader.GetAllAsync())
            .Where(c => c.TunnelId == config.TunnelId)
            .Select(c => c.CloudflareZoneId)
            .ToHashSet();
        var enabled = (await _routeReader.GetEnabledAsync())
            .Where(r => r.CloudflareZoneId is not null && domains.Contains(r.CloudflareZoneId))
            .ToList();
        await _tunnelService.SyncIngressAsync(config.ApiToken, config.AccountId, config.TunnelId, enabled);
    }

    private async Task<ResolvedTunnelConfig> RequireConfigAsync(string? zoneId)
    {
        // A route no domain has claimed has no tunnel, whatever other domains have.
        var config = zoneId is null ? null : await GetResolvedConfigAsync(zoneId);
        if (config is null)
        {
            throw new TunnelNotConfiguredException(
                "Cloudflare Tunnel is not configured for this domain. Save a Cloudflare API token on the Settings page, "
                + "then complete Tunnel Setup.");
        }

        return config;
    }
}
