using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using StageZero.Data;
using StageZero.Services.Tunnel;
using StageZero.Tests.Dns;
using StageZero.Tests.Fakes;
using StageZero.Tests.Infrastructure;

namespace StageZero.Tests.Data;

/// <summary>
/// Upgrading an install that published through its one tunnel: the live hostnames must come
/// through with the same tunnel, zone and rules, on either database.
/// </summary>
[Collection(AppCollection.Name)]
public class TunnelPerDomainMigrationTests
{
    private const string Routes = """
        INSERT INTO "TunnelRoutes" ("DomainName", "ForwardScheme", "ForwardHost", "ForwardPort", "IsEnabled",
            "CreatedAt", "UpdatedAt", "AccessMode", "AccessCreateServiceToken") VALUES
            ('a.example.com', 'http', 'localhost', 80, TRUE, '2026-01-02 03:04:05Z', '2026-01-02 03:04:05Z', 'none', FALSE),
            ('b.example.com', 'http', 'localhost', 81, TRUE, '2026-01-02 03:04:05Z', '2026-01-02 03:04:05Z', 'none', FALSE),
            ('elsewhere.test', 'http', 'localhost', 82, TRUE, '2026-01-02 03:04:05Z', '2026-01-02 03:04:05Z', 'none', FALSE),
            ('off.example.com', 'http', 'localhost', 83, FALSE, '2026-01-02 03:04:05Z', '2026-01-02 03:04:05Z', 'none', FALSE);
        """;

    private const string Tunnel = """
        INSERT INTO "TunnelConfigs" ("CloudflareZoneId", "CloudflareZoneName", "TunnelId", "TunnelName", "UpdatedAt")
            VALUES ('zone-1', 'example.com', 't-1', 'home', '2026-01-02 03:04:05Z');
        """;

    [Fact]
    public async Task Every_route_keeps_its_domain_and_the_next_push_is_what_it_was()
    {
        var tunnels = new FakeCloudflareTunnelService();
        await using var app = new StageZeroApp
        {
            ConfigureServices = services => services.AddScoped<ICloudflareTunnelService>(_ => tunnels)
        };
        await SeedBeforeUpgradeAsync(app, Tunnel, Routes);

        using var scope = app.Services.CreateScope(); // starts the app, which upgrades
        await CloudflareFakes.SaveTokenAsync(app, "account-1");
        await scope.ServiceProvider.GetRequiredService<ITunnelSyncService>().SyncDomainAsync("zone-1");

        await using var db = await app.CreateDbContextAsync();
        Assert.Equal(4, await db.TunnelRoutes.CountAsync(r => r.CloudflareZoneId == "zone-1"));
        // Every enabled route, including one outside the zone, as before the upgrade.
        Assert.Equal(["a.example.com", "b.example.com", "elsewhere.test"], tunnels.Ingress["t-1"]);
        Assert.Equal(["t-1"], tunnels.Ingress.Keys);
    }

    [Fact]
    public async Task Routes_without_a_tunnel_are_kept_for_when_there_is_one()
    {
        await using var app = new StageZeroApp();
        await SeedBeforeUpgradeAsync(app, Routes);

        await DatabaseInitializer.InitializeAsync(app.Database, NullLogger.Instance);

        await using var db = app.Database.CreateContext();
        Assert.Equal(4, await db.TunnelRoutes.CountAsync(r => r.CloudflareZoneId == null));
    }

    [Fact]
    public async Task The_upgrade_can_be_undone()
    {
        await using var app = new StageZeroApp();
        await SeedBeforeUpgradeAsync(app, Tunnel, Routes);
        await DatabaseInitializer.InitializeAsync(app.Database, NullLogger.Instance);

        await using var db = app.Database.CreateContext();
        await db.GetService<IMigrator>().MigrateAsync(DatabaseInitializer.CaseInsensitiveEmailMigration);

        Assert.Equal(4, (await db.Database.SqlQueryRaw<string>("""SELECT "DomainName" AS "Value" FROM "TunnelRoutes" """).ToListAsync()).Count);
    }

    private static async Task SeedBeforeUpgradeAsync(StageZeroApp app, params string[] rows)
    {
        await using var db = app.Database.CreateContext();
        await db.GetService<IMigrator>().MigrateAsync(DatabaseInitializer.CaseInsensitiveEmailMigration);
        foreach (var sql in rows) await db.Database.ExecuteSqlRawAsync(sql);
    }
}
