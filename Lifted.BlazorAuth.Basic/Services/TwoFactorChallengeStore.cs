using System.Collections.Concurrent;
using System.Security.Cryptography;

namespace Lifted.BlazorAuth.Basic.Services;

/// <summary>
/// The state between the two steps of a sign-in, and between asking for passkey options and
/// answering them. Each challenge is random, short-lived and single-use; nothing here is a
/// session. Register as a singleton.
/// <para>
/// The default, <see cref="InMemoryTwoFactorChallengeStore"/>, keeps them in this process: a
/// restart forgets them (the user enters their password again) and a host running several
/// instances behind a load balancer needs its own implementation.
/// </para>
/// </summary>
public interface ITwoFactorChallengeStore
{
    /// <summary>Starts a second step for this user; returns the token the client sends back.</summary>
    string Issue(int userId);

    /// <summary>The live challenge for a token, or null when unknown, expired, used or voided.</summary>
    TwoFactorChallenge? Find(string token);

    /// <summary>Ends a challenge. True only for the one caller that removed it.</summary>
    bool TryConsume(string token);

    /// <summary>Keeps the options of a passkey registration in progress, until it is finished.</summary>
    void SetPendingRegistration(int userId, string creationOptionsJson);

    /// <summary>Takes (and forgets) the options of the user's registration in progress, if still live.</summary>
    string? TakePendingRegistration(int userId);
}

/// <summary>One second step in progress.</summary>
public sealed class TwoFactorChallenge
{
    public required int UserId { get; init; }

    public required DateTimeOffset ExpiresAt { get; init; }

    /// <summary>Wrong answers so far; at <see cref="AuthService.MaxCodeAttempts"/> the challenge is void.</summary>
    public int FailedAttempts { get; set; }

    /// <summary>The passkey assertion options last handed out for this challenge, as JSON.</summary>
    public string? AssertionOptionsJson { get; set; }
}

public sealed class InMemoryTwoFactorChallengeStore : ITwoFactorChallengeStore
{
    /// <summary>How long the second step waits after a correct password.</summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(5);

    private readonly TimeProvider _time;
    private readonly ConcurrentDictionary<string, TwoFactorChallenge> _challenges = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<int, (string Json, DateTimeOffset ExpiresAt)> _registrations = new();

    public InMemoryTwoFactorChallengeStore(TimeProvider time)
    {
        _time = time;
    }

    public string Issue(int userId)
    {
        Sweep();
        var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
        _challenges[token] = new TwoFactorChallenge { UserId = userId, ExpiresAt = _time.GetUtcNow() + Lifetime };
        return token;
    }

    public TwoFactorChallenge? Find(string token)
    {
        if (string.IsNullOrEmpty(token) || !_challenges.TryGetValue(token, out var challenge))
        {
            return null;
        }

        if (challenge.ExpiresAt <= _time.GetUtcNow())
        {
            _challenges.TryRemove(token, out _);
            return null;
        }

        return challenge;
    }

    public bool TryConsume(string token) =>
        !string.IsNullOrEmpty(token) && _challenges.TryRemove(token, out var challenge) && challenge.ExpiresAt > _time.GetUtcNow();

    public void SetPendingRegistration(int userId, string creationOptionsJson) =>
        _registrations[userId] = (creationOptionsJson, _time.GetUtcNow() + Lifetime);

    public string? TakePendingRegistration(int userId) =>
        _registrations.TryRemove(userId, out var pending) && pending.ExpiresAt > _time.GetUtcNow() ? pending.Json : null;

    private void Sweep()
    {
        var now = _time.GetUtcNow();
        foreach (var (token, challenge) in _challenges)
        {
            if (challenge.ExpiresAt <= now) _challenges.TryRemove(token, out _);
        }

        foreach (var (userId, pending) in _registrations)
        {
            if (pending.ExpiresAt <= now) _registrations.TryRemove(userId, out _);
        }
    }
}
