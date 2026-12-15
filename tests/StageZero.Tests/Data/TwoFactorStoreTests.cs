using Lifted.BlazorAuth.Basic.DataAdapters;
using Lifted.BlazorAuth.Basic.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using StageZero.Tests.Infrastructure;

namespace StageZero.Tests.Data;

/// <summary>
/// The two-factor rows on the real database (SQLite here, PostgreSQL on CI's second leg, both
/// through their own migrations): every field round-trips, a recovery code redeems once, and
/// deleting a user takes their codes and passkeys with it.
/// </summary>
[Collection(AppCollection.Name)]
public class TwoFactorStoreTests
{
    private static async Task<(StageZeroApp App, int UserId)> StartAsync()
    {
        var app = new StageZeroApp();
        var user = await TestData.AddUserAsync(app, "owner@example.com", TestApi.Password);
        return (app, user.Id);
    }

    private static ITwoFactorStore Store(StageZeroApp app) =>
        app.Services.CreateScope().ServiceProvider.GetRequiredService<ITwoFactorStore>();

    [Fact]
    public async Task A_passkey_round_trips_every_field()
    {
        var (app, userId) = await StartAsync();
        await using var _ = app;
        var store = Store(app);
        var created = new DateTime(2026, 12, 14, 12, 0, 0, DateTimeKind.Utc);
        var passkey = new UserPasskey
        {
            UserId = userId,
            CredentialId = [1, 2, 3, 250],
            PublicKey = [4, 5, 6],
            UserHandle = [7, 8],
            SignCount = uint.MaxValue,
            Transports = "internal,hybrid",
            AaGuid = Guid.NewGuid(),
            IsBackupEligible = true,
            IsBackedUp = true,
            Name = "Laptop",
            CreatedAt = created,
            LastUsedAt = created.AddHours(1)
        };

        await store.AddPasskeyAsync(passkey);
        var found = await store.FindPasskeyAsync([1, 2, 3, 250]);

        Assert.NotNull(found);
        Assert.Equal(passkey.Id, found.Id);
        Assert.Equal(7, found.Id.Version);
        Assert.Equal(userId, found.UserId);
        Assert.Equal(passkey.PublicKey, found.PublicKey);
        Assert.Equal(passkey.UserHandle, found.UserHandle);
        Assert.Equal(uint.MaxValue, found.SignCount);
        Assert.Equal("internal,hybrid", found.Transports);
        Assert.Equal(passkey.AaGuid, found.AaGuid);
        Assert.True(found.IsBackupEligible);
        Assert.True(found.IsBackedUp);
        Assert.Equal("Laptop", found.Name);
        Assert.Equal(created, DateTime.SpecifyKind(found.CreatedAt, DateTimeKind.Utc));
        Assert.Equal(created.AddHours(1), DateTime.SpecifyKind(found.LastUsedAt!.Value, DateTimeKind.Utc));
        Assert.Null(await store.FindPasskeyAsync([1, 2, 3]));

        found.SignCount = 9;
        found.Name = "Phone";
        await store.UpdatePasskeyAsync(found);
        var updated = Assert.Single(await store.GetPasskeysAsync(userId));
        Assert.Equal(9, updated.SignCount);
        Assert.Equal("Phone", updated.Name);
    }

    [Fact]
    public async Task A_credential_id_belongs_to_one_passkey()
    {
        var (app, userId) = await StartAsync();
        await using var _ = app;
        var store = Store(app);
        await store.AddPasskeyAsync(new UserPasskey { UserId = userId, CredentialId = [9], PublicKey = [1], UserHandle = [1], Name = "A", CreatedAt = DateTime.UtcNow });

        await Assert.ThrowsAsync<DbUpdateException>(() =>
            store.AddPasskeyAsync(new UserPasskey { UserId = userId, CredentialId = [9], PublicKey = [1], UserHandle = [1], Name = "B", CreatedAt = DateTime.UtcNow }));
    }

    [Fact]
    public async Task A_recovery_code_redeems_once_and_a_new_set_replaces_the_old()
    {
        var (app, userId) = await StartAsync();
        await using var _ = app;
        var store = Store(app);
        var first = new string('a', 64);
        var second = new string('b', 64);
        await store.ReplaceRecoveryCodesAsync(userId, [first, second], DateTime.UtcNow);

        Assert.True(await store.RedeemRecoveryCodeAsync(userId, first, DateTime.UtcNow));
        Assert.False(await store.RedeemRecoveryCodeAsync(userId, first, DateTime.UtcNow));
        Assert.Equal(1, await store.CountUnusedRecoveryCodesAsync(userId));

        await store.ReplaceRecoveryCodesAsync(userId, [new string('c', 64)], DateTime.UtcNow);
        Assert.False(await store.RedeemRecoveryCodeAsync(userId, second, DateTime.UtcNow));
        Assert.Equal(1, await store.CountUnusedRecoveryCodesAsync(userId));
    }

    [Fact]
    public async Task Deleting_a_user_takes_their_codes_and_passkeys()
    {
        var (app, userId) = await StartAsync();
        await using var _ = app;
        var store = Store(app);
        await store.ReplaceRecoveryCodesAsync(userId, [new string('a', 64)], DateTime.UtcNow);
        await store.AddPasskeyAsync(new UserPasskey { UserId = userId, CredentialId = [1], PublicKey = [1], UserHandle = [1], Name = "A", CreatedAt = DateTime.UtcNow });

        await using (var db = await app.CreateDbContextAsync())
        {
            db.Users.Remove(await db.Users.SingleAsync());
            await db.SaveChangesAsync();
        }

        await using var check = await app.CreateDbContextAsync();
        Assert.Equal(0, await check.UserRecoveryCodes.CountAsync());
        Assert.Equal(0, await check.UserPasskeys.CountAsync());
    }
}
