using Lifted.BlazorAuth.Basic.DataAdapters;
using Lifted.BlazorAuth.Basic.Models;
using Lifted.BlazorAuth.Basic.Services;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;

namespace StageZero.Tests.Fakes;

/// <summary>Records every code the auth service would have delivered.</summary>
internal sealed class FakeCodeSink : IEmailService
{
    public List<(string To, string Code)> Sent { get; } = [];

    public Task SendVerificationCodeAsync(string toEmail, string code)
    {
        Sent.Add((toEmail, code));
        return Task.CompletedTask;
    }

    public Task SendPasswordResetCodeAsync(string toEmail, string code)
    {
        Sent.Add((toEmail, code));
        return Task.CompletedTask;
    }

    public Task<bool> IsConfiguredAsync() => Task.FromResult(false);
}

/// <summary>A users table in a list. Hands out copies, as a real DbContext-per-call would.</summary>
internal sealed class InMemoryUsers : IUserReader, IUserWriter
{
    private readonly List<User> _users = [];
    private int _nextId = 1;

    public IReadOnlyList<User> All => _users;

    public Task<User?> GetByIdAsync(int id) => Task.FromResult(Copy(_users.FirstOrDefault(u => u.Id == id)));

    public Task<User?> GetByEmailAsync(string email) =>
        Task.FromResult(Copy(_users.FirstOrDefault(u => u.Email == email)));

    public Task<List<User>> GetAllAsync() => Task.FromResult(_users.Select(u => Copy(u)!).ToList());

    public Task<User> InsertAsync(User user)
    {
        user.Id = _nextId++;
        _users.Add(Copy(user)!);
        return Task.FromResult(user);
    }

    public Task UpdateAsync(User user)
    {
        var index = _users.FindIndex(u => u.Id == user.Id);
        _users[index] = Copy(user)!;
        return Task.CompletedTask;
    }

    public Task DeleteAsync(User user)
    {
        _users.RemoveAll(u => u.Id == user.Id);
        return Task.CompletedTask;
    }

    private static User? Copy(User? user) => user is null ? null : (User)user.GetType()
        .GetMethod("MemberwiseClone", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!
        .Invoke(user, null)!;
}

/// <summary>
/// Unlike the real accessor (one static AsyncLocal), each instance keeps its own context, so
/// one test can play callers at two addresses.
/// </summary>
internal sealed class FixedHttpContextAccessor : IHttpContextAccessor
{
    public HttpContext? HttpContext { get; set; }
}

/// <summary>Recovery codes and passkeys in lists. Hands out copies, as a real DbContext-per-call would.</summary>
internal sealed class InMemoryTwoFactorStore : ITwoFactorStore
{
    private readonly object _gate = new();

    public List<UserRecoveryCode> RecoveryCodes { get; } = [];

    public List<UserPasskey> Passkeys { get; } = [];

    public Task<int> CountUnusedRecoveryCodesAsync(int userId)
    {
        lock (_gate) return Task.FromResult(RecoveryCodes.Count(c => c.UserId == userId && c.UsedAt == null));
    }

    public Task ReplaceRecoveryCodesAsync(int userId, IReadOnlyCollection<string> codeHashes, DateTime createdAt)
    {
        lock (_gate)
        {
            RecoveryCodes.RemoveAll(c => c.UserId == userId);
            RecoveryCodes.AddRange(codeHashes.Select(h => new UserRecoveryCode { UserId = userId, CodeHash = h, CreatedAt = createdAt }));
        }
        return Task.CompletedTask;
    }

    public Task<bool> RedeemRecoveryCodeAsync(int userId, string codeHash, DateTime usedAt)
    {
        lock (_gate)
        {
            var code = RecoveryCodes.FirstOrDefault(c => c.UserId == userId && c.CodeHash == codeHash && c.UsedAt == null);
            if (code is null) return Task.FromResult(false);
            code.UsedAt = usedAt;
            return Task.FromResult(true);
        }
    }

    public Task DeleteRecoveryCodesAsync(int userId)
    {
        lock (_gate) RecoveryCodes.RemoveAll(c => c.UserId == userId);
        return Task.CompletedTask;
    }

    public Task<List<UserPasskey>> GetPasskeysAsync(int userId)
    {
        lock (_gate) return Task.FromResult(Passkeys.Where(p => p.UserId == userId).Select(Copy).ToList());
    }

    public Task<UserPasskey?> FindPasskeyAsync(byte[] credentialId)
    {
        lock (_gate) return Task.FromResult(Passkeys.Where(p => p.CredentialId.SequenceEqual(credentialId)).Select(Copy).FirstOrDefault());
    }

    public Task AddPasskeyAsync(UserPasskey passkey)
    {
        lock (_gate) Passkeys.Add(Copy(passkey));
        return Task.CompletedTask;
    }

    public Task UpdatePasskeyAsync(UserPasskey passkey)
    {
        lock (_gate) Passkeys[Passkeys.FindIndex(p => p.Id == passkey.Id)] = Copy(passkey);
        return Task.CompletedTask;
    }

    public Task<bool> DeletePasskeyAsync(int userId, Guid passkeyId)
    {
        lock (_gate) return Task.FromResult(Passkeys.RemoveAll(p => p.UserId == userId && p.Id == passkeyId) > 0);
    }

    public Task DeletePasskeysAsync(int userId)
    {
        lock (_gate) Passkeys.RemoveAll(p => p.UserId == userId);
        return Task.CompletedTask;
    }

    private static UserPasskey Copy(UserPasskey p) => new()
    {
        Id = p.Id, UserId = p.UserId, CredentialId = p.CredentialId, PublicKey = p.PublicKey, UserHandle = p.UserHandle,
        SignCount = p.SignCount, Transports = p.Transports, AaGuid = p.AaGuid, IsBackupEligible = p.IsBackupEligible,
        IsBackedUp = p.IsBackedUp, Name = p.Name, CreatedAt = p.CreatedAt, LastUsedAt = p.LastUsedAt
    };
}

/// <summary>The state behind one test's auth services: shared, as the singletons and database are in the app.</summary>
internal sealed class TestAuthWorld
{
    public TestAuthWorld(InMemoryUsers users, TimeProvider? time = null, IAuthThrottle? throttle = null)
    {
        Users = users;
        Time = time ?? TimeProvider.System;
        Throttle = throttle ?? new AuthThrottle(Time);
        Challenges = new InMemoryTwoFactorChallengeStore(Time);
    }

    public InMemoryUsers Users { get; }
    public TimeProvider Time { get; }
    public IAuthThrottle Throttle { get; }
    public InMemoryTwoFactorStore Store { get; } = new();
    public InMemoryTwoFactorChallengeStore Challenges { get; }
    public IDataProtectionProvider DataProtection { get; } = new EphemeralDataProtectionProvider();
    public TwoFactorOptions Options { get; } = new() { Issuer = "StageZero" };

    public static ClientAddress Address(string address) => new(new FixedHttpContextAccessor
    {
        HttpContext = new DefaultHttpContext { Connection = { RemoteIpAddress = System.Net.IPAddress.Parse(address) } }
    });

    public TwoFactorService TwoFactor(string address = "203.0.113.10") => new(
        Users, Users, Store, Challenges, DataProtection, Throttle, Address(address), Time, Options,
        NullLogger<TwoFactorService>.Instance);

    public AuthService Auth(IEmailService? codes = null, string address = "203.0.113.10") => new(
        NullLogger<AuthService>.Instance,
        Users, Users, codes ?? new FakeCodeSink(),
        Throttle, Address(address), Time, TwoFactor(address));
}

internal static class TestAuth
{
    /// <summary>A real AuthService over fakes, for a caller at <paramref name="address"/>.</summary>
    public static AuthService Create(
        InMemoryUsers users,
        IEmailService codes,
        TimeProvider? time = null,
        IAuthThrottle? throttle = null,
        string address = "203.0.113.10") =>
        new TestAuthWorld(users, time, throttle).Auth(codes, address);
}
