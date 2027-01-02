using Microsoft.EntityFrameworkCore;
using StageZero.Data;
using StageZero.Models;

namespace StageZero.DataAdapters.TunnelConfigs;

// ═══════════════════════════════════════════════════════════════
// INTERFACE
// ═══════════════════════════════════════════════════════════════

public interface ITunnelConfigWriter
{
    /// <summary>Inserts the domain's row, or updates it in place if the domain has one.</summary>
    Task<TunnelConfig> UpsertAsync(TunnelConfig config);

    /// <summary>Forgets one domain's tunnel. Every other domain's is left as it is.</summary>
    Task DeleteAsync(string zoneId);
}

// ═══════════════════════════════════════════════════════════════
// IMPLEMENTATION
// ═══════════════════════════════════════════════════════════════

public class TunnelConfigWriter : ITunnelConfigWriter
{
    private readonly IDbContextFactory<ApplicationDbContext> _factory;

    public TunnelConfigWriter(IDbContextFactory<ApplicationDbContext> factory)
    {
        _factory = factory;
    }

    public async Task<TunnelConfig> UpsertAsync(TunnelConfig config)
    {
        await using var db = await _factory.CreateDbContextAsync();

        var existing = await db.TunnelConfigs.FirstOrDefaultAsync(c => c.CloudflareZoneId == config.CloudflareZoneId);
        config.UpdatedAt = DateTime.UtcNow;

        if (existing is null)
        {
            db.TunnelConfigs.Add(config);
        }
        else
        {
            existing.CloudflareZoneName = config.CloudflareZoneName;
            existing.TunnelId = config.TunnelId;
            existing.TunnelName = config.TunnelName;
            existing.UpdatedAt = config.UpdatedAt;
            config = existing;
        }

        await db.SaveChangesAsync();
        return config;
    }

    public async Task DeleteAsync(string zoneId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var existing = await db.TunnelConfigs.FirstOrDefaultAsync(c => c.CloudflareZoneId == zoneId);
        if (existing is null) return;

        db.TunnelConfigs.Remove(existing);
        await db.SaveChangesAsync();
    }
}
