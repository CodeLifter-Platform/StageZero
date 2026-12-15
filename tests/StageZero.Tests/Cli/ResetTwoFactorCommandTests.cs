using Lifted.BlazorAuth.Basic.Models;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using StageZero.Data;
using StageZero.Services.Cli;

namespace StageZero.Tests.Cli;

/// <summary>`StageZero reset-two-factor &lt;email&gt;`: for an operator who lost the device with their authenticator.</summary>
public sealed class ResetTwoFactorCommandTests : IDisposable
{
    private readonly string _directory = Directory.CreateTempSubdirectory("stagezero-cli-").FullName;
    private string DatabasePath => Path.Combine(_directory, "stagezero.db");

    [Fact]
    public async Task Turns_two_factor_off_and_removes_everything_the_lost_device_could_use()
    {
        var owner = await AddUserAsync("owner@example.com");
        var other = await AddUserAsync("other@example.com");
        using var output = new StringWriter();

        var exitCode = await ResetTwoFactorCommand.RunAsync(
            DatabaseSettings.Sqlite(DatabasePath), [ResetTwoFactorCommand.Name, "owner@example.com"], output);

        Assert.Equal(0, exitCode);
        Assert.Contains("Two-factor sign-in is off for owner@example.com", output.ToString());
        await using var db = DatabaseInitializer.CreateContext(DatabasePath);
        var after = await db.Users.SingleAsync(u => u.Id == owner.Id);
        Assert.False(after.TwoFactorEnabled);
        Assert.Null(after.ProtectedAuthenticatorKey);
        Assert.Null(after.LockoutEndsAt);
        Assert.Equal(owner.PasswordHash, after.PasswordHash);
        Assert.False(await db.UserRecoveryCodes.AnyAsync(c => c.UserId == owner.Id));
        Assert.False(await db.UserPasskeys.AnyAsync(p => p.UserId == owner.Id));

        // Nobody else's two-factor is touched.
        Assert.True((await db.Users.SingleAsync(u => u.Id == other.Id)).TwoFactorEnabled);
        Assert.True(await db.UserRecoveryCodes.AnyAsync(c => c.UserId == other.Id));
        Assert.True(await db.UserPasskeys.AnyAsync(p => p.UserId == other.Id));
    }

    [Fact]
    public async Task An_unknown_email_changes_nothing_and_lists_the_accounts()
    {
        await AddUserAsync("owner@example.com");
        using var output = new StringWriter();

        var exitCode = await ResetTwoFactorCommand.RunAsync(
            DatabaseSettings.Sqlite(DatabasePath), [ResetTwoFactorCommand.Name, "someone@example.com"], output);

        Assert.Equal(1, exitCode);
        Assert.Contains("Accounts: owner@example.com", output.ToString());
        await using var db = DatabaseInitializer.CreateContext(DatabasePath);
        Assert.True((await db.Users.SingleAsync()).TwoFactorEnabled);
    }

    [Fact]
    public async Task Without_an_email_it_prints_usage()
    {
        using var output = new StringWriter();

        var exitCode = await ResetTwoFactorCommand.RunAsync(DatabaseSettings.Sqlite(DatabasePath), [ResetTwoFactorCommand.Name], output);

        Assert.Equal(2, exitCode);
        Assert.Contains("Usage:", output.ToString());
    }

    private async Task<User> AddUserAsync(string email)
    {
        await DatabaseInitializer.InitializeAsync(DatabasePath, NullLogger.Instance);
        await using var db = DatabaseInitializer.CreateContext(DatabasePath);
        var user = new User
        {
            Email = email,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword("the password"),
            TwoFactorEnabled = true,
            ProtectedAuthenticatorKey = "CfDJ8-stand-in",
            LockoutEndsAt = DateTime.UtcNow.AddMinutes(10),
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        db.UserRecoveryCodes.Add(new UserRecoveryCode { UserId = user.Id, CodeHash = new string('a', 64), CreatedAt = DateTime.UtcNow });
        db.UserPasskeys.Add(new UserPasskey
        {
            UserId = user.Id, CredentialId = Guid.NewGuid().ToByteArray(), PublicKey = [1], UserHandle = [2],
            Name = "Phone", CreatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();
        return user;
    }

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        Directory.Delete(_directory, recursive: true);
    }
}
