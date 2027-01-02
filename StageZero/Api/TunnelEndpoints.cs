using StageZero.Models;
using StageZero.Services.Access;
using StageZero.Services.Tunnel;

namespace StageZero.Api;

/// <summary>
/// Tunnel setup and tunnel routes. Two secrets cross this boundary outward, both on purpose:
/// the connector token (the operator installs it on the host) and a freshly minted Access
/// service token's client secret, which appears in exactly one response and is stored nowhere.
/// </summary>
public static class TunnelEndpoints
{
    public static void MapTunnelEndpoints(this IEndpointRouteBuilder api)
    {
        var tunnel = api.MapGroup("/tunnel").RequireAuthorization(Session.OperatorPolicy).WithUserFacingErrors();

        // ── setup ──
        // Each call is about one domain, named by its zone. Leaving it out works while only one
        // domain has a tunnel.
        tunnel.MapGet("/config", async (string? zoneId, ITunnelSetupService setup) =>
            new ConfigResponse(ConfigView.From(await setup.GetSavedConfigAsync(zoneId))));

        // The account and token are the Settings page's; nothing here takes credentials.
        tunnel.MapGet("/account", async (ITunnelSetupService setup) =>
        {
            var (zones, tunnels) = await setup.LoadAccountAsync();
            var configs = await setup.GetAllConfigsAsync();
            return new AccountResponse(zones, tunnels.Select(t => TunnelView.From(t, configs)).ToList());
        });

        tunnel.MapPost("/create", async (CreateRequest request, ITunnelSetupService setup) =>
            SetupView.From(await setup.CreateTunnelAsync(request.ZoneId ?? string.Empty, request.TunnelName ?? string.Empty)));

        tunnel.MapPost("/adopt", async (AdoptRequest request, ITunnelSetupService setup) =>
            SetupView.From(await setup.AdoptTunnelAsync(request.ZoneId ?? string.Empty, request.TunnelId ?? string.Empty)));

        tunnel.MapPost("/connector-token", async (string? zoneId, ITunnelSetupService setup) =>
            new ConnectorTokenResponse(await setup.GetConnectorTokenAsync(zoneId)));

        tunnel.MapDelete("/config", async (string? zoneId, ITunnelSetupService setup) =>
        {
            await setup.ClearConfigurationAsync(zoneId);
            return Results.NoContent();
        });

        // ── routes ──
        var routes = tunnel.MapGroup("/routes");

        routes.MapGet("/", async (string? zoneId, ITunnelRouteService service) =>
        {
            var config = await service.GetTunnelAsync(zoneId);
            var all = await service.GetRoutesAsync(zoneId);
            return new RoutesResponse(config is not null, config?.TunnelName, config?.ZoneName,
                all.Select(RouteView.From).ToList());
        });

        routes.MapGet("/defaults", async (ITunnelRouteService service) =>
            AccessView.From(await service.BuildDefaultAccessAsync()));

        routes.MapGet("/{id:int}", async (int id, ITunnelRouteService service) =>
            await service.GetRouteAsync(id) is { } route
                ? Results.Ok(RouteView.From(route))
                : Results.Problem(title: "That route no longer exists.", statusCode: StatusCodes.Status404NotFound));

        routes.MapPost("/", async (TunnelRouteInput input, ITunnelRouteService service) =>
        {
            var (route, sync) = await service.SaveRouteAsync(null, input);
            return SaveResponse.From(route, sync);
        });

        routes.MapPut("/{id:int}", async (int id, TunnelRouteInput input, ITunnelRouteService service) =>
        {
            var (route, sync) = await service.SaveRouteAsync(id, input);
            return SaveResponse.From(route, sync);
        });

        routes.MapPost("/{id:int}/toggle", async (int id, ITunnelRouteService service) =>
        {
            var (route, sync) = await service.ToggleRouteAsync(id);
            return SaveResponse.From(route, sync);
        });

        routes.MapDelete("/{id:int}", async (int id, ITunnelRouteService service) =>
        {
            var teardown = await service.DeleteRouteAsync(id);
            return new DeleteResponse(teardown.ServiceTokenRetainedReason, teardown.Warnings);
        });

        routes.MapGet("/{id:int}/access-status", (int id, ITunnelRouteService service) =>
            service.GetAccessStatusAsync(id));

        // ── Access pickers ──
        tunnel.MapGet("/access/identity-providers", (ITunnelRouteService service) => service.GetIdentityProvidersAsync());
        tunnel.MapGet("/access/service-tokens", (ITunnelRouteService service) => service.GetServiceTokensAsync());
    }

    // ── contracts ────────────────────────────────────────────────

    public sealed record CreateRequest(string? ZoneId, string? TunnelName);

    public sealed record AdoptRequest(string? ZoneId, string? TunnelId);

    public sealed record ConfigResponse(ConfigView? Config);

    /// <summary>The saved tunnel. Its account and token are the Settings page's.</summary>
    public sealed record ConfigView(string? ZoneId, string? ZoneName, string? TunnelId, string? TunnelName)
    {
        public static ConfigView? From(TunnelConfig? c) => c is null
            ? null
            : new(c.CloudflareZoneId, c.CloudflareZoneName, c.TunnelId, c.TunnelName);
    }

    /// <param name="UsedBy">The domains StageZero already publishes through this tunnel.</param>
    public sealed record TunnelView(string Id, string Name, bool IsRemotelyManaged, string? Status, IReadOnlyList<string> UsedBy)
    {
        public static TunnelView From(TunnelInfo t, IEnumerable<TunnelConfig> configs) => new(
            t.Id, t.Name, t.IsRemotelyManaged, t.Status,
            configs.Where(c => c.TunnelId == t.Id).Select(c => c.CloudflareZoneName ?? c.CloudflareZoneId!).ToList());
    }

    public sealed record AccountResponse(IReadOnlyList<Services.Dns.CloudflareZone> Zones, IReadOnlyList<TunnelView> Tunnels);

    public sealed record SetupView(
        ConfigView Config, string ConnectorToken, bool WasLocallyManaged, IReadOnlyList<string> SharedWith)
    {
        public static SetupView From(TunnelSetupResult r) =>
            new(ConfigView.From(r.Config)!, r.ConnectorToken, r.WasLocallyManaged, r.SharedWith);
    }

    public sealed record ConnectorTokenResponse(string ConnectorToken);

    public sealed record RoutesResponse(bool IsConfigured, string? TunnelName, string? ZoneName, IReadOnlyList<RouteView> Routes);

    public sealed record RouteView(
        int Id, string DomainName, string? ZoneId, string ForwardScheme, string ForwardHost, int ForwardPort, string ForwardUrl,
        bool IsEnabled, string? Notes, AccessView Access, DateTime CreatedAt, DateTime UpdatedAt)
    {
        public static RouteView From(TunnelRoute r) => new(
            r.Id, r.DomainName, r.CloudflareZoneId, r.ForwardScheme, r.ForwardHost, r.ForwardPort, r.ForwardUrl,
            r.IsEnabled, r.Notes, AccessView.From(r.Access), r.CreatedAt, r.UpdatedAt);
    }

    /// <summary>The desired Access configuration plus when it last reached Cloudflare.</summary>
    public sealed record AccessView(
        AccessMode Mode, string ModeName, string? AllowedEmails, string? AllowedEmailDomains, string? AllowedIdpIds,
        string? SessionDuration, bool CreateServiceToken, string? ServiceTokenName, string? ServiceTokenId,
        string? ServiceTokenDuration, DateTime? SyncedAt)
    {
        public static AccessView From(RouteAccessSettings a) => new(
            a.Mode, a.Mode.ToDisplayName(), a.AllowedEmails, a.AllowedEmailDomains, a.AllowedIdpIds,
            a.SessionDuration, a.CreateServiceToken, a.ServiceTokenName, a.ServiceTokenId,
            a.ServiceTokenDuration, a.SyncedAt);
    }

    /// <summary>The one and only copy of a new service token's secret, for the operator to save.</summary>
    public sealed record NewServiceTokenView(string Name, string ClientId, string ClientSecret, DateTime? ExpiresAt);

    public sealed record SaveResponse(RouteView Route, NewServiceTokenView? NewServiceToken)
    {
        public static SaveResponse From(TunnelRoute route, RouteSyncResult? sync) => new(
            RouteView.From(route),
            sync?.Access?.NewServiceToken is { } t ? new(t.Name, t.ClientId, t.ClientSecret, t.ExpiresAt) : null);
    }

    public sealed record DeleteResponse(string? ServiceTokenRetainedReason, IReadOnlyList<string> Warnings);
}
