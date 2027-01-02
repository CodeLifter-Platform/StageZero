using StageZero.DataAdapters.DnsProviders;
using StageZero.DataAdapters.TunnelConfigs;
using StageZero.DataAdapters.TunnelRoutes;
using StageZero.Models;
using StageZero.Services.Dns;
using StageZero.Services.Tunnel;

namespace StageZero.Services.Domains;

// ═══════════════════════════════════════════════════════════════
// INTERFACE
// ═══════════════════════════════════════════════════════════════

/// <summary>
/// The domains StageZero manages, each a Cloudflare zone. A domain isn't stored on its own: it
/// is any zone with a DNS provider or a tunnel, so the list can't disagree with what is managed,
/// and an install from before the list existed has its domains in it already.
/// </summary>
public interface IDomainService
{
    Task<List<ManagedDomain>> GetDomainsAsync();

    /// <summary>Starts managing a zone the saved token can see. Changes nothing at Cloudflare.</summary>
    Task<ManagedDomain> AddDomainAsync(string zoneId);

    /// <summary>
    /// Stops managing a domain: forgets its DNS records and tunnel. Refused while it has tunnel
    /// routes, which are live hostnames. Changes nothing at Cloudflare.
    /// </summary>
    Task RemoveDomainAsync(string zoneId);
}

// ═══════════════════════════════════════════════════════════════
// DTOs
// ═══════════════════════════════════════════════════════════════

/// <param name="Name">Cloudflare's zone name, or the name its DNS provider was given when no tunnel recorded one.</param>
/// <param name="ManagesDns">It has a DNS provider, switched on or not.</param>
public sealed record ManagedDomain(
    string ZoneId, string Name, bool ManagesDns, bool DnsUpdatesEnabled, int RecordCount, string? TunnelName, int RouteCount);

// ═══════════════════════════════════════════════════════════════
// IMPLEMENTATION
// ═══════════════════════════════════════════════════════════════

public class DomainService : IDomainService
{
    private readonly ILogger<DomainService> _logger;
    private readonly IDnsProviderReader _providerReader;
    private readonly ITunnelConfigReader _configReader;
    private readonly ITunnelRouteReader _routeReader;
    private readonly IDnsConfigService _dns;
    private readonly ITunnelSetupService _tunnelSetup;

    public DomainService(
        ILogger<DomainService> logger,
        IDnsProviderReader providerReader,
        ITunnelConfigReader configReader,
        ITunnelRouteReader routeReader,
        IDnsConfigService dns,
        ITunnelSetupService tunnelSetup)
    {
        _logger = logger;
        _providerReader = providerReader;
        _configReader = configReader;
        _routeReader = routeReader;
        _dns = dns;
        _tunnelSetup = tunnelSetup;
    }

    public async Task<List<ManagedDomain>> GetDomainsAsync()
    {
        var providers = (await _providerReader.GetAllAsync())
            .Where(p => !string.IsNullOrWhiteSpace(p.ZoneId))
            .ToLookup(p => p.ZoneId!);
        var tunnels = (await _configReader.GetAllAsync()).ToDictionary(c => c.CloudflareZoneId!);
        var routes = (await _routeReader.GetAllAsync()).ToLookup(r => r.CloudflareZoneId);

        return providers.Select(p => p.Key).Union(tunnels.Keys)
            .Select(zoneId =>
            {
                var tunnel = tunnels.GetValueOrDefault(zoneId);
                var dns = providers[zoneId].ToList();
                return new ManagedDomain(
                    zoneId,
                    tunnel?.CloudflareZoneName ?? dns.FirstOrDefault()?.Name ?? zoneId,
                    dns.Count > 0,
                    dns.Any(p => p.IsActive),
                    dns.Sum(p => p.DnsRecords.Count),
                    tunnel?.TunnelName,
                    routes[zoneId].Count());
            })
            .OrderBy(d => d.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
    }

    public async Task<ManagedDomain> AddDomainAsync(string zoneId)
    {
        zoneId = zoneId.Trim();
        if (zoneId.Length == 0) throw new UserFacingException("Pick a domain.");

        // The name comes from Cloudflare, never the caller.
        var zone = (await _dns.GetCloudflareZonesAsync()).FirstOrDefault(z => z.Id == zoneId)
                   ?? throw new UserFacingException("That domain isn't visible to the saved Cloudflare token.");

        if (!(await _providerReader.GetAllAsync()).Any(p => p.ZoneId == zone.Id))
        {
            await _dns.AddProviderAsync(zone.Name, zone.Id, isActive: true);
            _logger.LogInformation("Now managing the domain {Domain}", zone.Name);
        }

        return (await GetDomainsAsync()).Single(d => d.ZoneId == zone.Id);
    }

    public async Task RemoveDomainAsync(string zoneId)
    {
        var domain = (await GetDomainsAsync()).FirstOrDefault(d => d.ZoneId == zoneId)
                     ?? throw UserFacingException.NotFound("StageZero isn't managing that domain.");

        if (domain.RouteCount > 0)
        {
            throw UserFacingException.Conflict(
                $"{domain.Name} has {domain.RouteCount} tunnel route(s). Delete them first, so none is left live and unmanaged.");
        }

        if (await _configReader.GetByZoneAsync(zoneId) is not null) await _tunnelSetup.ClearConfigurationAsync(zoneId);
        foreach (var provider in (await _providerReader.GetAllAsync()).Where(p => p.ZoneId == zoneId))
        {
            await _dns.DeleteProviderAsync(provider.Id);
        }

        _logger.LogInformation("No longer managing the domain {Domain}", domain.Name);
    }
}
