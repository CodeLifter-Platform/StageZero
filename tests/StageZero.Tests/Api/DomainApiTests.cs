using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using StageZero.Api;
using StageZero.Services.Access;
using StageZero.Services.Domains;
using StageZero.Services.Tunnel;
using StageZero.Tests.Dns;
using StageZero.Tests.Fakes;
using StageZero.Tests.Infrastructure;

namespace StageZero.Tests.Api;

/// <summary>
/// Several domains on one install: each has its own DNS, tunnel and routes, and nothing done
/// to one may take another's hostnames down.
/// </summary>
[Collection(AppCollection.Name)]
public class DomainApiTests
{
    private readonly FakeCloudflareTunnelService _tunnels = new();
    private readonly FakeCloudflareAccessService _access = new();

    private async Task<(StageZeroApp App, HttpClient Client)> StartAsync()
    {
        var app = new StageZeroApp
        {
            ConfigureServices = services =>
            {
                services.AddScoped<ICloudflareTunnelService>(_ => _tunnels);
                services.AddScoped<ICloudflareAccessService>(_ => _access);
            }
        };
        app.Http.OnGet("https://api.cloudflare.com/client/v4/zones", CloudflareFakes.List(
            new { id = "z-first", name = "first.test" },
            new { id = "z-second", name = "second.test" },
            new { id = "z-lab", name = "lab.first.test" }));
        await CloudflareFakes.SaveTokenAsync(app, "account-1");
        return (app, await app.SignedInClientAsync());
    }

    private static async Task<TunnelEndpoints.SetupView> CreateAsync(HttpClient client, string zoneId, string name) =>
        await (await client.PostJsonAsync("/api/tunnel/create", new { zoneId, tunnelName = name })).ReadAsync<TunnelEndpoints.SetupView>();

    private static Task<HttpResponseMessage> AdoptAsync(HttpClient client, string zoneId, string tunnelId) =>
        client.PostJsonAsync("/api/tunnel/adopt", new { zoneId, tunnelId });

    private static object Route(string domain) => new
    {
        domainName = domain, forwardScheme = "http", forwardHost = "localhost", forwardPort = 8080, isEnabled = true,
        access = new { mode = "none" }
    };

    private static async Task<TunnelEndpoints.RouteView> AddRouteAsync(HttpClient client, string domain) =>
        (await (await client.PostJsonAsync("/api/tunnel/routes", Route(domain))).ReadAsync<TunnelEndpoints.SaveResponse>()).Route;

    private static async Task<TunnelEndpoints.RoutesResponse> RoutesAsync(HttpClient client, string zoneId) =>
        await (await client.GetAsync($"/api/tunnel/routes?zoneId={zoneId}")).ReadAsync<TunnelEndpoints.RoutesResponse>();

    [Fact]
    public async Task Each_domain_has_its_own_tunnel_routes_and_dns_zone()
    {
        var (app, client) = await StartAsync();
        await using var _ = app;
        using var __ = client;
        var first = (await CreateAsync(client, "z-first", "one")).Config.TunnelId!;
        await AddRouteAsync(client, "app.first.test");

        var second = (await CreateAsync(client, "z-second", "two")).Config.TunnelId!;
        await AddRouteAsync(client, "app.second.test");

        Assert.Equal(["app.first.test"], _tunnels.Ingress[first]);
        Assert.Equal(["app.second.test"], _tunnels.Ingress[second]);
        Assert.Equal(("z-first", first), _tunnels.CnameTargets["app.first.test"]);
        Assert.Equal(("z-second", second), _tunnels.CnameTargets["app.second.test"]);

        var routes = await RoutesAsync(client, "z-second");
        Assert.Equal(("two", "second.test"), (routes.TunnelName, routes.ZoneName));
        Assert.Equal(["app.second.test"], routes.Routes.Select(r => r.DomainName));
        var config = await (await client.GetAsync("/api/tunnel/config?zoneId=z-first")).ReadAsync<TunnelEndpoints.ConfigResponse>();
        Assert.Equal(first, config.Config?.TunnelId);
    }

    [Fact]
    public async Task Domains_sharing_a_tunnel_never_push_each_other_off_it()
    {
        var (app, client) = await StartAsync();
        await using var _ = app;
        using var __ = client;
        var tunnel = (await CreateAsync(client, "z-first", "shared")).Config.TunnelId!;
        var first = await AddRouteAsync(client, "app.first.test");

        var joined = await (await AdoptAsync(client, "z-second", tunnel)).ReadAsync<TunnelEndpoints.SetupView>();
        Assert.Equal(["first.test"], joined.SharedWith);
        Assert.Equal(["app.first.test"], _tunnels.Ingress[tunnel]);

        var second = await AddRouteAsync(client, "app.second.test");
        Assert.Equal(["app.first.test", "app.second.test"], _tunnels.Ingress[tunnel]);

        await client.PostJsonAsync($"/api/tunnel/routes/{first.Id}/toggle");
        Assert.Equal(["app.second.test"], _tunnels.Ingress[tunnel]);
        await client.PostJsonAsync($"/api/tunnel/routes/{first.Id}/toggle");
        await client.DeleteAsync($"/api/tunnel/routes/{second.Id}");
        Assert.Equal(["app.first.test"], _tunnels.Ingress[tunnel]);
        Assert.Equal(["app.first.test"], _tunnels.Cnames);
    }

    [Theory]
    [InlineData("z-first")]
    [InlineData("z-second")]
    public async Task A_domain_with_live_routes_cannot_leave_a_shared_tunnel(string leaving)
    {
        var (app, client) = await StartAsync();
        await using var _ = app;
        using var __ = client;
        var tunnel = (await CreateAsync(client, "z-first", "shared")).Config.TunnelId!;
        await AdoptAsync(client, "z-second", tunnel);
        var route = await AddRouteAsync(client, leaving == "z-first" ? "app.first.test" : "app.second.test");

        var disconnect = await client.DeleteAsync($"/api/tunnel/config?zoneId={leaving}");
        var replace = await client.PostJsonAsync("/api/tunnel/create", new { zoneId = leaving, tunnelName = "own" });

        Assert.Contains("shares the tunnel shared with", await disconnect.ProblemTitleAsync(HttpStatusCode.Conflict));
        Assert.Contains("shares the tunnel shared with", await replace.ProblemTitleAsync(HttpStatusCode.Conflict));
        Assert.Single(_tunnels.Tunnels); // refused before Cloudflare was asked for one

        await client.PostJsonAsync($"/api/tunnel/routes/{route.Id}/toggle");
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync($"/api/tunnel/config?zoneId={leaving}")).StatusCode);
        await using var db = await app.CreateDbContextAsync();
        Assert.NotEqual(leaving, (await db.TunnelConfigs.SingleAsync()).CloudflareZoneId);
    }

    [Fact]
    public async Task A_hostname_goes_to_its_most_specific_domain_and_cannot_move_to_another()
    {
        var (app, client) = await StartAsync();
        await using var _ = app;
        using var __ = client;
        await CreateAsync(client, "z-first", "one");
        await CreateAsync(client, "z-lab", "two");

        var route = await AddRouteAsync(client, "app.lab.first.test");
        Assert.Equal("z-lab", route.ZoneId);
        Assert.Equal("z-first", (await AddRouteAsync(client, "notlab.first.test")).ZoneId);

        var unmanaged = await client.PostJsonAsync("/api/tunnel/routes", Route("app.second.test"));
        Assert.Contains("isn't in a domain with a tunnel", await unmanaged.ProblemTitleAsync(HttpStatusCode.BadRequest));

        var moved = await client.PutJsonAsync($"/api/tunnel/routes/{route.Id}", Route("app.first.test"));
        Assert.Contains("can't move to another domain", await moved.ProblemTitleAsync(HttpStatusCode.BadRequest));
        Assert.Equal(("z-lab", "tunnel-2"), _tunnels.CnameTargets["app.lab.first.test"]);
    }

    [Fact]
    public async Task A_route_saved_before_its_domain_had_a_tunnel_is_claimed_by_that_domain_only()
    {
        var (app, client) = await StartAsync();
        await using var _ = app;
        using var __ = client;
        await client.PostJsonAsync("/api/tunnel/routes", Route("app.second.test"));

        await CreateAsync(client, "z-first", "one");
        Assert.Empty(_tunnels.Ingress);
        Assert.Single((await RoutesAsync(client, "z-first")).Routes); // unclaimed: still in sight

        var second = (await CreateAsync(client, "z-second", "two")).Config.TunnelId!;
        Assert.Equal(["app.second.test"], _tunnels.Ingress[second]);
        Assert.Empty((await RoutesAsync(client, "z-first")).Routes);
    }

    [Fact]
    public async Task With_several_domains_a_call_that_names_none_is_refused_rather_than_guessed()
    {
        var (app, client) = await StartAsync();
        await using var _ = app;
        using var __ = client;
        await CreateAsync(client, "z-first", "one");
        await CreateAsync(client, "z-second", "two");

        Assert.Equal("Choose a domain.", await (await client.DeleteAsync("/api/tunnel/config")).ProblemTitleAsync(HttpStatusCode.BadRequest));
        Assert.Equal("Choose a domain.", await (await client.PostJsonAsync("/api/tunnel/connector-token")).ProblemTitleAsync(HttpStatusCode.BadRequest));
        await using var db = await app.CreateDbContextAsync();
        Assert.Equal(2, await db.TunnelConfigs.CountAsync());
    }

    [Fact]
    public async Task Domains_are_listed_added_by_zone_and_removed_only_without_routes()
    {
        var (app, client) = await StartAsync();
        await using var _ = app;
        using var __ = client;
        await CreateAsync(client, "z-first", "one"); // a tunnel alone makes a domain
        var route = await AddRouteAsync(client, "app.first.test");

        var added = await (await client.PostJsonAsync("/api/domains", new { zoneId = "z-second" })).ReadAsync<ManagedDomain>();
        await client.PostJsonAsync("/api/domains", new { zoneId = "z-second" }); // twice is once
        Assert.Equal(new ManagedDomain("z-second", "second.test", true, true, 0, null, 0), added);
        Assert.Equal(
            [new("z-first", "first.test", false, false, 0, "one", 1), added],
            await (await client.GetAsync("/api/domains")).ReadAsync<List<ManagedDomain>>());

        var unseen = await client.PostJsonAsync("/api/domains", new { zoneId = "someone-elses" });
        Assert.Contains("isn't visible", await unseen.ProblemTitleAsync(HttpStatusCode.BadRequest));
        var live = await client.DeleteAsync("/api/domains/z-first");
        Assert.Contains("1 tunnel route(s)", await live.ProblemTitleAsync(HttpStatusCode.Conflict));

        await client.DeleteAsync($"/api/tunnel/routes/{route.Id}");
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync("/api/domains/z-first")).StatusCode);
        Assert.Equal([added], await (await client.GetAsync("/api/domains")).ReadAsync<List<ManagedDomain>>());
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync("/api/domains/z-second")).StatusCode);
        Assert.Empty(await (await client.GetAsync("/api/domains")).ReadAsync<List<ManagedDomain>>());
    }
}
