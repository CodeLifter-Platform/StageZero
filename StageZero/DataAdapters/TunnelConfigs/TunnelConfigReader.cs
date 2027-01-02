using Microsoft.EntityFrameworkCore;
using StageZero.Data;
using StageZero.Models;

namespace StageZero.DataAdapters.TunnelConfigs;

// ═══════════════════════════════════════════════════════════════
// INTERFACE
// ═══════════════════════════════════════════════════════════════

public interface ITunnelConfigReader
{
    /// <summary>Every domain's tunnel, oldest first. Rows setup never finished are left out.</summary>
    Task<List<TunnelConfig>> GetAllAsync();

    /// <summary>One domain's tunnel, or null if setup has not run for it.</summary>
    Task<TunnelConfig?> GetByZoneAsync(string zoneId);
}

// ═══════════════════════════════════════════════════════════════
// IMPLEMENTATION
// ═══════════════════════════════════════════════════════════════

public class TunnelConfigReader : ITunnelConfigReader
{
    private readonly IDbContextFactory<ApplicationDbContext> _factory;

    public TunnelConfigReader(IDbContextFactory<ApplicationDbContext> factory)
    {
        _factory = factory;
    }

    public async Task<List<TunnelConfig>> GetAllAsync()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var all = await db.TunnelConfigs
            .AsNoTracking()
            .OrderBy(c => c.Id)
            .ToListAsync();
        return all.Where(c => c.IsConfigured).ToList();
    }

    public async Task<TunnelConfig?> GetByZoneAsync(string zoneId) =>
        (await GetAllAsync()).FirstOrDefault(c => c.CloudflareZoneId == zoneId);
}
