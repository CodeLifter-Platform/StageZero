using Lifted.BlazorAuth.Basic.Data;
using Lifted.BlazorAuth.Basic.Models;
using Microsoft.EntityFrameworkCore;

namespace Lifted.BlazorAuth.Basic.DataAdapters;

// ═══════════════════════════════════════════════════════════════
// INTERFACE
// ═══════════════════════════════════════════════════════════════

/// <summary>Recovery codes and passkeys: the rows two-factor sign-in keeps beside the user.</summary>
public interface ITwoFactorStore
{
    Task<int> CountUnusedRecoveryCodesAsync(int userId);

    /// <summary>Replaces every recovery code the user has (used or not) with these digests.</summary>
    Task ReplaceRecoveryCodesAsync(int userId, IReadOnlyCollection<string> codeHashes, DateTime createdAt);

    /// <summary>
    /// Marks the user's unused code with this digest used. True only for the one call that
    /// does so: a code can't be redeemed twice, not even by two requests at once.
    /// </summary>
    Task<bool> RedeemRecoveryCodeAsync(int userId, string codeHash, DateTime usedAt);

    Task DeleteRecoveryCodesAsync(int userId);

    Task<List<UserPasskey>> GetPasskeysAsync(int userId);

    /// <summary>The passkey with this credential id, whoever it belongs to.</summary>
    Task<UserPasskey?> FindPasskeyAsync(byte[] credentialId);

    Task AddPasskeyAsync(UserPasskey passkey);

    Task UpdatePasskeyAsync(UserPasskey passkey);

    /// <summary>False when the user has no passkey with that id (including someone else's).</summary>
    Task<bool> DeletePasskeyAsync(int userId, Guid passkeyId);

    Task DeletePasskeysAsync(int userId);
}

// ═══════════════════════════════════════════════════════════════
// IMPLEMENTATION
// ═══════════════════════════════════════════════════════════════

public class TwoFactorStore : ITwoFactorStore
{
    private readonly IDbContextFactory<BasicAuthDbContext> _factory;

    public TwoFactorStore(IDbContextFactory<BasicAuthDbContext> factory)
    {
        _factory = factory;
    }

    public async Task<int> CountUnusedRecoveryCodesAsync(int userId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        return await db.UserRecoveryCodes.CountAsync(c => c.UserId == userId && c.UsedAt == null);
    }

    public async Task ReplaceRecoveryCodesAsync(int userId, IReadOnlyCollection<string> codeHashes, DateTime createdAt)
    {
        await using var db = await _factory.CreateDbContextAsync();
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.UserRecoveryCodes.Where(c => c.UserId == userId).ExecuteDeleteAsync();
        db.UserRecoveryCodes.AddRange(codeHashes.Select(hash => new UserRecoveryCode
        {
            UserId = userId,
            CodeHash = hash,
            CreatedAt = createdAt
        }));
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
    }

    public async Task<bool> RedeemRecoveryCodeAsync(int userId, string codeHash, DateTime usedAt)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var redeemed = await db.UserRecoveryCodes
            .Where(c => c.UserId == userId && c.CodeHash == codeHash && c.UsedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(c => c.UsedAt, usedAt));
        return redeemed > 0;
    }

    public async Task DeleteRecoveryCodesAsync(int userId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        await db.UserRecoveryCodes.Where(c => c.UserId == userId).ExecuteDeleteAsync();
    }

    public async Task<List<UserPasskey>> GetPasskeysAsync(int userId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        return await db.UserPasskeys.AsNoTracking()
            .Where(p => p.UserId == userId)
            .OrderBy(p => p.CreatedAt)
            .ToListAsync();
    }

    public async Task<UserPasskey?> FindPasskeyAsync(byte[] credentialId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        return await db.UserPasskeys.AsNoTracking().FirstOrDefaultAsync(p => p.CredentialId == credentialId);
    }

    public async Task AddPasskeyAsync(UserPasskey passkey)
    {
        await using var db = await _factory.CreateDbContextAsync();
        db.UserPasskeys.Add(passkey);
        await db.SaveChangesAsync();
    }

    public async Task UpdatePasskeyAsync(UserPasskey passkey)
    {
        await using var db = await _factory.CreateDbContextAsync();
        db.UserPasskeys.Update(passkey);
        await db.SaveChangesAsync();
    }

    public async Task<bool> DeletePasskeyAsync(int userId, Guid passkeyId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        return await db.UserPasskeys.Where(p => p.UserId == userId && p.Id == passkeyId).ExecuteDeleteAsync() > 0;
    }

    public async Task DeletePasskeysAsync(int userId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        await db.UserPasskeys.Where(p => p.UserId == userId).ExecuteDeleteAsync();
    }
}
