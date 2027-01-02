using StageZero.DataAdapters.TunnelConfigs;
using StageZero.DataAdapters.TunnelRoutes;
using StageZero.Models;
using StageZero.Services.Cloudflare;
using StageZero.Services.Dns;

namespace StageZero.Services.Tunnel;

// ═══════════════════════════════════════════════════════════════
// INTERFACE
// ═══════════════════════════════════════════════════════════════

/// <summary>
/// The tunnel setup wizard, one domain at a time: list what the account holds, create a tunnel
/// for the domain or adopt one (which may be another domain's, and is then shared), and hand back the connector token for the host install. Every call uses the token and account
/// saved on the Settings page; none takes credentials from the caller.
/// </summary>
public interface ITunnelSetupService
{
    /// <summary>The domain's tunnel; with no domain named, the first one set up.</summary>
    Task<TunnelConfig?> GetSavedConfigAsync(string? zoneId = null);

    /// <summary>Every domain that has a tunnel.</summary>
    Task<List<TunnelConfig>> GetAllConfigsAsync();

    /// <summary>Lists the zones and tunnels the saved token can see.</summary>
    Task<(List<CloudflareZone> Zones, List<TunnelInfo> Tunnels)> LoadAccountAsync();

    Task<TunnelSetupResult> CreateTunnelAsync(string zoneId, string tunnelName);

    /// <summary>
    /// Adopts a tunnel already on the account. Whether it needs switching to remote config
    /// is read from Cloudflare, not taken from the caller.
    /// </summary>
    Task<TunnelSetupResult> AdoptTunnelAsync(string zoneId, string tunnelId);

    /// <summary>Re-fetches the connector token for the domain's tunnel.</summary>
    Task<string> GetConnectorTokenAsync(string? zoneId = null);

    /// <summary>
    /// Forgets the domain's tunnel. Refused while the domain has enabled routes on a tunnel
    /// other domains use: their next change would drop those routes from it.
    /// </summary>
    Task ClearConfigurationAsync(string? zoneId = null);
}

// ═══════════════════════════════════════════════════════════════
// DTOs
// ═══════════════════════════════════════════════════════════════

/// <param name="WasLocallyManaged">The adopted tunnel used a local config.yml, which must now be retired on the host.</param>
/// <param name="SharedWith">The other domains already publishing through this tunnel, whose connector serves this one too.</param>
public sealed record TunnelSetupResult(
    TunnelConfig Config, string ConnectorToken, bool WasLocallyManaged, IReadOnlyList<string> SharedWith);

// ═══════════════════════════════════════════════════════════════
// IMPLEMENTATION
// ═══════════════════════════════════════════════════════════════

public class TunnelSetupService : ITunnelSetupService
{
    private readonly ILogger<TunnelSetupService> _logger;
    private readonly ITunnelConfigReader _configReader;
    private readonly ITunnelConfigWriter _configWriter;
    private readonly ITunnelRouteReader _routeReader;
    private readonly ITunnelRouteWriter _routeWriter;
    private readonly ICloudflareService _cloudflareService;
    private readonly ICloudflareTunnelService _tunnelService;
    private readonly ICloudflareCredentialService _credentials;
    private readonly ITunnelSyncService _syncService;

    public TunnelSetupService(
        ILogger<TunnelSetupService> logger,
        ITunnelConfigReader configReader,
        ITunnelConfigWriter configWriter,
        ITunnelRouteReader routeReader,
        ITunnelRouteWriter routeWriter,
        ICloudflareService cloudflareService,
        ICloudflareTunnelService tunnelService,
        ICloudflareCredentialService credentials,
        ITunnelSyncService syncService)
    {
        _logger = logger;
        _configReader = configReader;
        _configWriter = configWriter;
        _routeReader = routeReader;
        _routeWriter = routeWriter;
        _cloudflareService = cloudflareService;
        _tunnelService = tunnelService;
        _credentials = credentials;
        _syncService = syncService;
    }

    public async Task<TunnelConfig?> GetSavedConfigAsync(string? zoneId = null) =>
        string.IsNullOrWhiteSpace(zoneId)
            ? (await _configReader.GetAllAsync()).FirstOrDefault()
            : await _configReader.GetByZoneAsync(zoneId);

    public Task<List<TunnelConfig>> GetAllConfigsAsync() => _configReader.GetAllAsync();

    public async Task<(List<CloudflareZone> Zones, List<TunnelInfo> Tunnels)> LoadAccountAsync()
    {
        var (apiToken, accountId) = await RequireCredentialsAsync();
        _logger.LogInformation("Loading Cloudflare zones and tunnels for account {AccountId}", accountId);

        List<CloudflareZone> zones;
        List<TunnelInfo> tunnels;
        try
        {
            // Reuses the DNS provider's zone listing: same token, same endpoint.
            zones = await _cloudflareService.GetZonesAsync(apiToken);
            tunnels = await _tunnelService.ListTunnelsAsync(apiToken, accountId);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to load Cloudflare account details");
            throw new UserFacingException($"Could not reach Cloudflare with the saved token: {ex.Message}", ex);
        }

        if (zones.Count == 0)
        {
            throw new UserFacingException(
                "The token is valid but can't see any zones. Check that it has Zone → Zone → Read.");
        }

        return (zones, tunnels);
    }

    public async Task<TunnelSetupResult> CreateTunnelAsync(string zoneId, string tunnelName)
    {
        var (apiToken, accountId) = await RequireCredentialsAsync();
        tunnelName = tunnelName?.Trim() ?? string.Empty;
        if (tunnelName.Length == 0) throw new UserFacingException("Tunnel name is required.");
        var zone = await RequireZoneAsync(apiToken, zoneId);
        await RequireFreeToLeaveTunnelAsync(zone.Id, nextTunnelId: null);

        try
        {
            var tunnel = await _tunnelService.CreateTunnelAsync(apiToken, accountId, tunnelName);
            return await SaveAndFetchTokenAsync(apiToken, accountId, zone, tunnel, wasLocal: false);
        }
        catch (Exception ex) when (ex is not UserFacingException)
        {
            _logger.LogError(ex, "Failed to create tunnel {TunnelName}", tunnelName);
            throw new UserFacingException($"Could not create the tunnel: {ex.Message}", ex);
        }
    }

    public async Task<TunnelSetupResult> AdoptTunnelAsync(string zoneId, string tunnelId)
    {
        var (apiToken, accountId) = await RequireCredentialsAsync();
        var zone = await RequireZoneAsync(apiToken, zoneId);
        await RequireFreeToLeaveTunnelAsync(zone.Id, nextTunnelId: tunnelId);

        try
        {
            var tunnel = (await _tunnelService.ListTunnelsAsync(apiToken, accountId))
                         .FirstOrDefault(t => t.Id == tunnelId)
                         ?? throw UserFacingException.NotFound("That tunnel isn't on the account any more.");

            // A tunnel created from a local config.yml must be switched to remotely-managed
            // before StageZero can push ingress rules to it.
            var wasLocal = !tunnel.IsRemotelyManaged;
            if (wasLocal)
            {
                await _tunnelService.AdoptTunnelAsync(apiToken, accountId, tunnel.Id);
            }

            return await SaveAndFetchTokenAsync(apiToken, accountId, zone, tunnel, wasLocal);
        }
        catch (Exception ex) when (ex is not UserFacingException)
        {
            _logger.LogError(ex, "Failed to adopt tunnel {TunnelId}", tunnelId);
            throw new UserFacingException($"Could not adopt the tunnel: {ex.Message}", ex);
        }
    }

    public async Task<string> GetConnectorTokenAsync(string? zoneId = null)
    {
        var domain = await RequireDomainAsync(zoneId);
        var config = (domain is null ? null : await _syncService.GetResolvedConfigAsync(domain.CloudflareZoneId))
                     ?? throw UserFacingException.Conflict("No usable tunnel configuration is saved. Run setup again.");
        try
        {
            return await _tunnelService.GetConnectorTokenAsync(config.ApiToken, config.AccountId, config.TunnelId);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to refresh the connector token");
            throw new UserFacingException($"Could not fetch the connector token: {ex.Message}", ex);
        }
    }

    public async Task ClearConfigurationAsync(string? zoneId = null)
    {
        var domain = await RequireDomainAsync(zoneId);
        if (domain is null) return;
        await RequireFreeToLeaveTunnelAsync(domain.CloudflareZoneId!, nextTunnelId: null);

        _logger.LogWarning("Clearing the saved Cloudflare Tunnel configuration for {ZoneName}", domain.CloudflareZoneName);
        await _configWriter.DeleteAsync(domain.CloudflareZoneId!);
    }

    /// <summary>
    /// The named domain's tunnel. Naming none is fine while only one domain has a tunnel, and
    /// refused once it would be a guess. Null when there is nothing saved.
    /// </summary>
    private async Task<TunnelConfig?> RequireDomainAsync(string? zoneId)
    {
        if (!string.IsNullOrWhiteSpace(zoneId)) return await _configReader.GetByZoneAsync(zoneId);

        var all = await _configReader.GetAllAsync();
        return all.Count > 1 ? throw new UserFacingException("Choose a domain.") : all.FirstOrDefault();
    }

    /// <summary>
    /// A domain on a shared tunnel can't drop off it while it has enabled routes: the next push
    /// for any domain still on the tunnel would leave those hostnames out, and they would go
    /// down later with nothing said. A tunnel of its own keeps serving, so it may be left.
    /// </summary>
    private async Task RequireFreeToLeaveTunnelAsync(string zoneId, string? nextTunnelId)
    {
        var all = await _configReader.GetAllAsync();
        var current = all.FirstOrDefault(c => c.CloudflareZoneId == zoneId);
        if (current is null || current.TunnelId == nextTunnelId) return;

        var sharing = SharingWith(all, current.TunnelId!, zoneId);
        if (sharing.Count == 0) return;
        if (!(await _routeReader.GetEnabledAsync()).Any(r => r.CloudflareZoneId == zoneId)) return;

        throw UserFacingException.Conflict(
            $"{current.CloudflareZoneName} shares the tunnel {current.TunnelName} with {string.Join(", ", sharing)}. "
            + "Disable or delete its tunnel routes first, so none goes offline unnoticed.");
    }

    private static List<string> SharingWith(IEnumerable<TunnelConfig> all, string tunnelId, string zoneId) =>
        all.Where(c => c.TunnelId == tunnelId && c.CloudflareZoneId != zoneId)
            .Select(c => c.CloudflareZoneName ?? c.CloudflareZoneId!)
            .ToList();

    private async Task<(string ApiToken, string AccountId)> RequireCredentialsAsync()
    {
        var credentials = await _credentials.RequireAsync(needsAccount: true);
        return (credentials.ApiToken, credentials.AccountId!);
    }

    /// <summary>The zone, looked up with the saved token so its name comes from Cloudflare.</summary>
    private async Task<CloudflareZone> RequireZoneAsync(string apiToken, string zoneId)
    {
        if (string.IsNullOrWhiteSpace(zoneId)) throw new UserFacingException("Pick a zone.");
        List<CloudflareZone> zones;
        try
        {
            zones = await _cloudflareService.GetZonesAsync(apiToken);
        }
        catch (Exception ex)
        {
            throw new UserFacingException($"Could not reach Cloudflare with the saved token: {ex.Message}", ex);
        }

        return zones.FirstOrDefault(z => z.Id == zoneId.Trim())
               ?? throw new UserFacingException("That zone isn't visible to this token.");
    }

    private async Task<TunnelSetupResult> SaveAndFetchTokenAsync(
        string apiToken, string accountId, CloudflareZone zone, TunnelInfo tunnel, bool wasLocal)
    {
        var saved = await _configWriter.UpsertAsync(new TunnelConfig
        {
            CloudflareZoneId = zone.Id,
            CloudflareZoneName = zone.Name,
            TunnelId = tunnel.Id,
            TunnelName = tunnel.Name
        });

        var connectorToken = await _tunnelService.GetConnectorTokenAsync(apiToken, accountId, tunnel.Id);

        // Routes saved before their domain had a tunnel belong to it from now on, unless a
        // more specific domain with a tunnel has the better claim.
        var domains = await _configReader.GetAllAsync();
        var routes = await _routeReader.GetAllAsync();
        foreach (var route in routes.Where(r => r.CloudflareZoneId is null))
        {
            var owner = DomainNames.MostSpecific(route.DomainName, domains, d => d.CloudflareZoneName);
            if (owner?.CloudflareZoneId != zone.Id) continue;
            route.CloudflareZoneId = zone.Id;
            await _routeWriter.UpdateAsync(route);
        }

        // Publish existing routes to the newly connected tunnel. Skipped when there are none:
        // an empty push writes a catch-all-only config, which would take down an adopted
        // tunnel before the user has re-created its routes.
        var onThisTunnel = domains.Where(d => d.TunnelId == tunnel.Id).Select(d => d.CloudflareZoneId).ToHashSet();
        if (routes.Any(r => r.CloudflareZoneId is not null && onThisTunnel.Contains(r.CloudflareZoneId)))
        {
            await _syncService.SyncDomainAsync(zone.Id);
        }

        _logger.LogInformation("Tunnel {TunnelName} ({TunnelId}) configured for zone {ZoneName}",
            tunnel.Name, tunnel.Id, zone.Name);
        return new TunnelSetupResult(saved, connectorToken, wasLocal, SharingWith(domains, tunnel.Id, zone.Id));
    }
}
