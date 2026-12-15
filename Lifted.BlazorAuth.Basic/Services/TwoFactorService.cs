using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Fido2NetLib;
using Fido2NetLib.Objects;
using Lifted.BlazorAuth.Basic.Data;
using Lifted.BlazorAuth.Basic.DataAdapters;
using Lifted.BlazorAuth.Basic.Models;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OtpNet;

namespace Lifted.BlazorAuth.Basic.Services;

/// <summary>Settings for two-factor sign-in.</summary>
public sealed class TwoFactorOptions
{
    /// <summary>The name an authenticator app files the account under, and a passkey prompt shows.</summary>
    public string Issuer { get; set; } = "Lifted";

    /// <summary>How many recovery codes a set holds.</summary>
    public int RecoveryCodeCount { get; set; } = 10;

    /// <summary>The most passkeys one account may register.</summary>
    public int MaxPasskeys { get; set; } = 20;
}

// ═══════════════════════════════════════════════════════════════
// INTERFACE
// ═══════════════════════════════════════════════════════════════

/// <summary>
/// Two-factor sign-in: an authenticator app (TOTP), single-use recovery codes, and passkeys
/// (WebAuthn) as another way through the second step. Turning it on takes a verified
/// authenticator code; after that, a correct password only earns a challenge
/// (<see cref="IssueChallengeAsync"/>) that one of the three factors must answer.
/// <para>
/// The account calls take the user's id: the host decides who is signed in, and must only
/// pass the current user's own id.
/// </para>
/// </summary>
public interface ITwoFactorService
{
    Task<TwoFactorStatus> GetStatusAsync(int userId);

    /// <summary>
    /// The authenticator key to add to an app, made on first call and kept until it is reset.
    /// Refused while two-factor is on: the key is shown only while setting it up.
    /// </summary>
    Task<TwoFactorResult<AuthenticatorSetup>> GetAuthenticatorSetupAsync(int userId);

    /// <summary>
    /// Turns two-factor on with a code from the app. Returns a new set of recovery codes, or an
    /// empty list when unused ones from an earlier set remain.
    /// </summary>
    Task<TwoFactorResult<IReadOnlyList<string>>> EnableAsync(int userId, string code);

    /// <summary>Turns it off. The key, recovery codes and passkeys are kept for turning it back on.</summary>
    Task<bool> DisableAsync(int userId);

    /// <summary>Turns it off and replaces the key: the entry in the current app stops working.</summary>
    Task<bool> ResetAuthenticatorAsync(int userId);

    /// <summary>A new set of recovery codes; the old ones stop working. Only while two-factor is on.</summary>
    Task<TwoFactorResult<IReadOnlyList<string>>> RegenerateRecoveryCodesAsync(int userId);

    /// <summary>WebAuthn creation options (JSON, for <c>navigator.credentials.create</c>).</summary>
    Task<TwoFactorResult<string>> BeginPasskeyRegistrationAsync(int userId, PasskeyRelyingParty relyingParty);

    /// <summary>Checks the browser's new credential against the options just handed out and saves it.</summary>
    Task<TwoFactorResult<PasskeyInfo>> CompletePasskeyRegistrationAsync(
        int userId, string attestationJson, PasskeyRelyingParty relyingParty, string? name);

    Task<TwoFactorResult<PasskeyInfo>> RenamePasskeyAsync(int userId, Guid passkeyId, string name);

    Task<bool> DeletePasskeyAsync(int userId, Guid passkeyId);

    // ── sign-in ──────────────────────────────────────────────────

    /// <summary>The second step for a user whose password was just accepted. Returns the token.</summary>
    Task<string> IssueChallengeAsync(User user);

    Task<bool> HasPasskeysAsync(int userId);

    /// <summary>
    /// WebAuthn request options (JSON, for <c>navigator.credentials.get</c>) limited to the
    /// challenge's own user's passkeys. Null when the challenge is gone or the user has none.
    /// </summary>
    Task<string?> GetPasskeyAssertionOptionsAsync(string token, PasskeyRelyingParty relyingParty);

    /// <summary>
    /// Answers a challenge. A wrong answer counts against the caller's address, the account's
    /// lockout and the challenge (void after <see cref="AuthService.MaxCodeAttempts"/>); a right
    /// one ends the challenge and returns the user.
    /// </summary>
    Task<AuthResult> VerifyChallengeAsync(string token, TwoFactorProof proof);
}

// ═══════════════════════════════════════════════════════════════
// IMPLEMENTATION
// ═══════════════════════════════════════════════════════════════

public class TwoFactorService : ITwoFactorService
{
    // A Data Protection purpose string is part of the key: never change it, or every stored
    // authenticator key stops decrypting.
    public const string AuthenticatorKeyPurpose = "Lifted.BlazorAuth.Basic.AuthenticatorKey.v1";

    /// <summary>No look-alikes (0/O, 1/I), so a code read off paper is typed right.</summary>
    private const string RecoveryAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    private const string WrongCode = "That code is not valid.";

    private readonly IUserReader _users;
    private readonly IUserWriter _userWriter;
    private readonly ITwoFactorStore _store;
    private readonly ITwoFactorChallengeStore _challenges;
    private readonly IDataProtector _protector;
    private readonly IAuthThrottle _throttle;
    private readonly ClientAddress _clientAddress;
    private readonly TimeProvider _time;
    private readonly TwoFactorOptions _options;
    private readonly ILogger<TwoFactorService> _logger;

    public TwoFactorService(
        IUserReader users,
        IUserWriter userWriter,
        ITwoFactorStore store,
        ITwoFactorChallengeStore challenges,
        IDataProtectionProvider dataProtection,
        IAuthThrottle throttle,
        ClientAddress clientAddress,
        TimeProvider time,
        TwoFactorOptions options,
        ILogger<TwoFactorService> logger)
    {
        _users = users;
        _userWriter = userWriter;
        _store = store;
        _challenges = challenges;
        _protector = dataProtection.CreateProtector(AuthenticatorKeyPurpose);
        _throttle = throttle;
        _clientAddress = clientAddress;
        _time = time;
        _options = options;
        _logger = logger;
    }

    private DateTime UtcNow => _time.GetUtcNow().UtcDateTime;

    // ── recovery from the server (no running app) ────────────────

    /// <summary>
    /// Turns two-factor off for a user who lost their device, from outside the app (a CLI on
    /// the server). Removes the authenticator key, every recovery code and every passkey, so
    /// nothing on the lost device works if it is turned back on. Lifts any lockout. The
    /// caller saves the changes.
    /// </summary>
    public static async Task TurnOffAsync(BasicAuthDbContext db, User user, CancellationToken cancellationToken = default)
    {
        user.TwoFactorEnabled = false;
        user.ProtectedAuthenticatorKey = null;
        user.AuthenticatorLastUsedStep = null;
        user.FailedLoginCount = 0;
        user.LockoutEndsAt = null;
        db.UserRecoveryCodes.RemoveRange(await db.UserRecoveryCodes.Where(c => c.UserId == user.Id).ToListAsync(cancellationToken));
        db.UserPasskeys.RemoveRange(await db.UserPasskeys.Where(p => p.UserId == user.Id).ToListAsync(cancellationToken));
    }

    // ── account ──────────────────────────────────────────────────

    public async Task<TwoFactorStatus> GetStatusAsync(int userId)
    {
        var user = await _users.GetByIdAsync(userId) ?? throw new AuthServiceException("No such user.");
        var passkeys = await _store.GetPasskeysAsync(userId);
        return new TwoFactorStatus(
            user.TwoFactorEnabled,
            user.ProtectedAuthenticatorKey is not null,
            await _store.CountUnusedRecoveryCodesAsync(userId),
            passkeys.Select(Info).ToList());
    }

    public async Task<TwoFactorResult<AuthenticatorSetup>> GetAuthenticatorSetupAsync(int userId)
    {
        var user = await _users.GetByIdAsync(userId) ?? throw new AuthServiceException("No such user.");
        if (user.TwoFactorEnabled)
        {
            return TwoFactorResult<AuthenticatorSetup>.Fail("Two-factor is already on. Reset the authenticator to set up a new one.");
        }

        var key = ReadKey(user);
        if (key is null)
        {
            key = RandomNumberGenerator.GetBytes(20); // 160 bits, RFC 4226's recommendation
            user.ProtectedAuthenticatorKey = _protector.Protect(Base32Encoding.ToString(key));
            user.AuthenticatorLastUsedStep = null;
            await _userWriter.UpdateAsync(user);
        }

        var secret = Base32Encoding.ToString(key).TrimEnd('=');
        return TwoFactorResult<AuthenticatorSetup>.Ok(new AuthenticatorSetup(FormatKey(secret), AuthenticatorUri(user.Email, secret)));
    }

    public async Task<TwoFactorResult<IReadOnlyList<string>>> EnableAsync(int userId, string code)
    {
        var user = await _users.GetByIdAsync(userId) ?? throw new AuthServiceException("No such user.");
        if (user.TwoFactorEnabled)
        {
            return TwoFactorResult<IReadOnlyList<string>>.Fail("Two-factor is already on.");
        }

        var key = ReadKey(user);
        if (key is null)
        {
            return TwoFactorResult<IReadOnlyList<string>>.Fail("Set up the authenticator app first.");
        }

        if (MatchTotp(key, code, user.AuthenticatorLastUsedStep) is not { } step)
        {
            return TwoFactorResult<IReadOnlyList<string>>.Fail("That code is not valid. Check the app shows the right account and the time on this device is correct.");
        }

        user.TwoFactorEnabled = true;
        user.AuthenticatorLastUsedStep = step;
        await _userWriter.UpdateAsync(user);

        var codes = await _store.CountUnusedRecoveryCodesAsync(userId) == 0
            ? await NewRecoveryCodesAsync(userId)
            : [];
        _logger.LogInformation("Two-factor sign-in turned on for {Email}", user.Email);
        return TwoFactorResult<IReadOnlyList<string>>.Ok(codes);
    }

    public async Task<bool> DisableAsync(int userId)
    {
        var user = await _users.GetByIdAsync(userId);
        if (user is null) return false;
        user.TwoFactorEnabled = false;
        await _userWriter.UpdateAsync(user);
        _logger.LogInformation("Two-factor sign-in turned off for {Email}", user.Email);
        return true;
    }

    public async Task<bool> ResetAuthenticatorAsync(int userId)
    {
        var user = await _users.GetByIdAsync(userId);
        if (user is null) return false;
        user.TwoFactorEnabled = false;
        user.ProtectedAuthenticatorKey = null; // the next setup makes a new one
        user.AuthenticatorLastUsedStep = null;
        await _userWriter.UpdateAsync(user);
        _logger.LogInformation("Authenticator reset (two-factor off) for {Email}", user.Email);
        return true;
    }

    public async Task<TwoFactorResult<IReadOnlyList<string>>> RegenerateRecoveryCodesAsync(int userId)
    {
        var user = await _users.GetByIdAsync(userId) ?? throw new AuthServiceException("No such user.");
        if (!user.TwoFactorEnabled)
        {
            return TwoFactorResult<IReadOnlyList<string>>.Fail("Turn on two-factor first.");
        }

        return TwoFactorResult<IReadOnlyList<string>>.Ok(await NewRecoveryCodesAsync(userId));
    }

    public async Task<TwoFactorResult<string>> BeginPasskeyRegistrationAsync(int userId, PasskeyRelyingParty relyingParty)
    {
        var user = await _users.GetByIdAsync(userId) ?? throw new AuthServiceException("No such user.");
        var existing = await _store.GetPasskeysAsync(userId);
        if (existing.Count >= _options.MaxPasskeys)
        {
            return TwoFactorResult<string>.Fail($"An account can have at most {_options.MaxPasskeys} passkeys.");
        }

        var options = Fido(relyingParty).RequestNewCredential(new RequestNewCredentialParams
        {
            User = new Fido2User
            {
                // One random handle per user, shared by their passkeys: never the email or the row id.
                Id = existing.FirstOrDefault()?.UserHandle ?? RandomNumberGenerator.GetBytes(32),
                Name = user.Email,
                DisplayName = user.Email
            },
            ExcludeCredentials = existing.Select(p => new PublicKeyCredentialDescriptor(p.CredentialId)).ToList(),
            AuthenticatorSelection = new AuthenticatorSelection
            {
                ResidentKey = ResidentKeyRequirement.Preferred,
                UserVerification = UserVerificationRequirement.Preferred
            },
            AttestationPreference = AttestationConveyancePreference.None
        });

        var json = options.ToJson();
        _challenges.SetPendingRegistration(userId, json);
        return TwoFactorResult<string>.Ok(json);
    }

    public async Task<TwoFactorResult<PasskeyInfo>> CompletePasskeyRegistrationAsync(
        int userId, string attestationJson, PasskeyRelyingParty relyingParty, string? name)
    {
        if (_challenges.TakePendingRegistration(userId) is not { } optionsJson)
        {
            return TwoFactorResult<PasskeyInfo>.Fail("The passkey request expired. Try adding it again.");
        }

        var existing = await _store.GetPasskeysAsync(userId);
        if (existing.Count >= _options.MaxPasskeys)
        {
            return TwoFactorResult<PasskeyInfo>.Fail($"An account can have at most {_options.MaxPasskeys} passkeys.");
        }

        RegisteredPublicKeyCredential credential;
        try
        {
            var response = JsonSerializer.Deserialize<AuthenticatorAttestationRawResponse>(attestationJson)
                ?? throw new JsonException("Empty credential.");
            credential = await Fido(relyingParty).MakeNewCredentialAsync(new MakeNewCredentialParams
            {
                AttestationResponse = response,
                OriginalOptions = CredentialCreateOptions.FromJson(optionsJson),
                IsCredentialIdUniqueToUserCallback = async (args, _) => await _store.FindPasskeyAsync(args.CredentialId) is null
            });
        }
        catch (Exception ex) when (ex is Fido2VerificationException or JsonException or FormatException or ArgumentException or InvalidOperationException)
        {
            _logger.LogWarning(ex, "Passkey registration refused for user {UserId}", userId);
            return TwoFactorResult<PasskeyInfo>.Fail("That passkey could not be verified. Try again.");
        }

        var passkey = new UserPasskey
        {
            UserId = userId,
            CredentialId = credential.Id,
            PublicKey = credential.PublicKey,
            UserHandle = credential.User.Id,
            SignCount = credential.SignCount,
            Transports = credential.Transports is { Length: > 0 } t
                ? string.Join(',', t.Select(x => x.ToString().ToLowerInvariant()))
                : null,
            AaGuid = credential.AaGuid,
            IsBackupEligible = credential.IsBackupEligible,
            IsBackedUp = credential.IsBackedUp,
            Name = CleanName(name) ?? $"Passkey {existing.Count + 1}",
            CreatedAt = UtcNow
        };
        await _store.AddPasskeyAsync(passkey);
        _logger.LogInformation("Passkey {PasskeyId} added for user {UserId}", passkey.Id, userId);
        return TwoFactorResult<PasskeyInfo>.Ok(Info(passkey));
    }

    public async Task<TwoFactorResult<PasskeyInfo>> RenamePasskeyAsync(int userId, Guid passkeyId, string name)
    {
        if (CleanName(name) is not { } clean)
        {
            return TwoFactorResult<PasskeyInfo>.Fail("Give the passkey a name.");
        }

        var passkey = (await _store.GetPasskeysAsync(userId)).FirstOrDefault(p => p.Id == passkeyId);
        if (passkey is null)
        {
            return TwoFactorResult<PasskeyInfo>.Fail("That passkey no longer exists.");
        }

        passkey.Name = clean;
        await _store.UpdatePasskeyAsync(passkey);
        return TwoFactorResult<PasskeyInfo>.Ok(Info(passkey));
    }

    public Task<bool> DeletePasskeyAsync(int userId, Guid passkeyId) => _store.DeletePasskeyAsync(userId, passkeyId);

    // ── sign-in ──────────────────────────────────────────────────

    public Task<string> IssueChallengeAsync(User user) => Task.FromResult(_challenges.Issue(user.Id));

    public async Task<bool> HasPasskeysAsync(int userId) => (await _store.GetPasskeysAsync(userId)).Count > 0;

    public async Task<string?> GetPasskeyAssertionOptionsAsync(string token, PasskeyRelyingParty relyingParty)
    {
        if (_challenges.Find(token) is not { } challenge) return null;

        var passkeys = await _store.GetPasskeysAsync(challenge.UserId);
        if (passkeys.Count == 0) return null;

        var options = Fido(relyingParty).GetAssertionOptions(new GetAssertionOptionsParams
        {
            // Only this user's passkeys: the browser offers nothing else, and the check below
            // refuses anything else anyway.
            AllowedCredentials = passkeys.Select(p => new PublicKeyCredentialDescriptor(p.CredentialId)).ToList(),
            UserVerification = UserVerificationRequirement.Preferred
        });
        challenge.AssertionOptionsJson = options.ToJson();
        return challenge.AssertionOptionsJson;
    }

    public async Task<AuthResult> VerifyChallengeAsync(string token, TwoFactorProof proof)
    {
        var address = _clientAddress.Value;
        if (_throttle.RetryAfter(AuthThrottleScope.Login, address) is { } wait)
        {
            _logger.LogWarning("Two-factor step refused: {ClientAddress} is throttled", address);
            return AuthResult.Failed(new AuthThrottledException(wait).Message);
        }

        if (_challenges.Find(token) is not { } challenge)
        {
            return AuthResult.Expired();
        }

        var user = await _users.GetByIdAsync(challenge.UserId);
        if (user is null || !user.IsActive || !user.TwoFactorEnabled)
        {
            _challenges.TryConsume(token);
            return AuthResult.Expired();
        }

        if (user.LockoutEndsAt > UtcNow)
        {
            _challenges.TryConsume(token);
            var minutes = Math.Max(1, (int)Math.Ceiling((user.LockoutEndsAt.Value - UtcNow).TotalMinutes));
            return AuthResult.Failed($"Too many failed sign-ins. This account is locked for {minutes} minute(s).");
        }

        var accepted = proof switch
        {
            TwoFactorProof.AuthenticatorCode code => CheckAuthenticatorCode(user, code.Code),
            TwoFactorProof.RecoveryCode code => await CheckRecoveryCodeAsync(user, code.Code),
            TwoFactorProof.Passkey passkey => await CheckPasskeyAsync(user, challenge, passkey),
            _ => false
        };

        if (!accepted)
        {
            return await RecordWrongAnswerAsync(user, token, challenge, address);
        }

        // Single use: of two requests answering one challenge, only one signs in.
        if (!_challenges.TryConsume(token))
        {
            return AuthResult.Expired();
        }

        user.FailedLoginCount = 0;
        user.LockoutEndsAt = null;
        user.LastLoginAt = UtcNow;
        await _userWriter.UpdateAsync(user);
        _logger.LogInformation("User {Email} passed the two-factor step ({Factor})", user.Email, proof.GetType().Name);
        return AuthResult.Succeeded(user);
    }

    private async Task<AuthResult> RecordWrongAnswerAsync(User user, string token, TwoFactorChallenge challenge, string address)
    {
        _throttle.RecordFailure(AuthThrottleScope.Login, address);

        user.FailedLoginCount++;
        var locked = user.FailedLoginCount >= AuthService.MaxFailedLogins;
        if (locked)
        {
            user.LockoutEndsAt = UtcNow + AuthService.LockoutDuration;
            user.FailedLoginCount = 0;
            _logger.LogWarning("User {Email} locked out after {Count} failed sign-ins", user.Email, AuthService.MaxFailedLogins);
        }

        await _userWriter.UpdateAsync(user);
        _logger.LogWarning("Wrong second factor for user {Email} ({ClientAddress})", user.Email, address);

        challenge.FailedAttempts++;
        if (locked || challenge.FailedAttempts >= AuthService.MaxCodeAttempts)
        {
            _challenges.TryConsume(token);
            return locked
                ? AuthResult.Failed($"Too many failed sign-ins. This account is locked for {(int)AuthService.LockoutDuration.TotalMinutes} minute(s).")
                : AuthResult.Expired();
        }

        return AuthResult.Failed(WrongCode);
    }

    private bool CheckAuthenticatorCode(User user, string code)
    {
        if (ReadKey(user) is not { } key || MatchTotp(key, code, user.AuthenticatorLastUsedStep) is not { } step)
        {
            return false;
        }

        user.AuthenticatorLastUsedStep = step; // saved with the success
        return true;
    }

    private async Task<bool> CheckRecoveryCodeAsync(User user, string code)
    {
        var normalized = NormalizeRecoveryCode(code);
        return normalized.Length == 16 && await _store.RedeemRecoveryCodeAsync(user.Id, HashRecoveryCode(normalized), UtcNow);
    }

    private async Task<bool> CheckPasskeyAsync(User user, TwoFactorChallenge challenge, TwoFactorProof.Passkey proof)
    {
        // The options are single-use too: one assertion per request for options.
        var optionsJson = challenge.AssertionOptionsJson;
        challenge.AssertionOptionsJson = null;
        if (optionsJson is null) return false;

        try
        {
            var response = JsonSerializer.Deserialize<AuthenticatorAssertionRawResponse>(proof.AssertionJson);
            if (response?.RawId is not { Length: > 0 } credentialId) return false;

            // Someone else's passkey (or an unknown one) is a wrong answer like a wrong code.
            var passkey = await _store.FindPasskeyAsync(credentialId);
            if (passkey is null || passkey.UserId != user.Id) return false;

            var result = await Fido(proof.RelyingParty).MakeAssertionAsync(new MakeAssertionParams
            {
                AssertionResponse = response,
                OriginalOptions = AssertionOptions.FromJson(optionsJson),
                StoredPublicKey = passkey.PublicKey,
                StoredSignatureCounter = (uint)passkey.SignCount,
                IsUserHandleOwnerOfCredentialIdCallback = (args, _) => Task.FromResult(
                    args.CredentialId.AsSpan().SequenceEqual(passkey.CredentialId)
                    && (args.UserHandle is null || args.UserHandle.AsSpan().SequenceEqual(passkey.UserHandle)))
            });

            passkey.SignCount = result.SignCount;
            passkey.IsBackedUp = result.IsBackedUp;
            passkey.LastUsedAt = UtcNow;
            await _store.UpdatePasskeyAsync(passkey);
            return true;
        }
        catch (Exception ex) when (ex is Fido2VerificationException or JsonException or FormatException or ArgumentException or InvalidOperationException)
        {
            _logger.LogWarning(ex, "Passkey assertion refused for user {UserId}", user.Id);
            return false;
        }
    }

    // ── helpers ──────────────────────────────────────────────────

    private byte[]? ReadKey(User user)
    {
        if (user.ProtectedAuthenticatorKey is null) return null;
        try
        {
            return Base32Encoding.ToBytes(_protector.Unprotect(user.ProtectedAuthenticatorKey));
        }
        catch (CryptographicException ex)
        {
            // The key ring that encrypted it is gone: the authenticator can't be checked.
            _logger.LogError(ex, "Could not decrypt the authenticator key of {Email}; the data-protection key ring may have been lost", user.Email);
            return null;
        }
    }

    /// <summary>
    /// The 30-second step a six-digit code matches (one step either side, for clock drift), or
    /// null; never a step at or before <paramref name="lastUsedStep"/>, so a code is used once.
    /// </summary>
    private long? MatchTotp(byte[] key, string code, long? lastUsedStep)
    {
        var digits = new string((code ?? string.Empty).Where(c => !char.IsWhiteSpace(c) && c != '-').ToArray());
        if (digits.Length != 6 || !digits.All(char.IsAsciiDigit)) return null;

        var totp = new Totp(key);
        if (!totp.VerifyTotp(UtcNow, digits, out var step, new VerificationWindow(previous: 1, future: 1))) return null;
        return lastUsedStep is { } last && step <= last ? null : step;
    }

    private async Task<IReadOnlyList<string>> NewRecoveryCodesAsync(int userId)
    {
        var codes = Enumerable.Range(0, _options.RecoveryCodeCount)
            .Select(_ => RandomNumberGenerator.GetString(RecoveryAlphabet, 16))
            .ToList();
        await _store.ReplaceRecoveryCodesAsync(userId, codes.Select(HashRecoveryCode).ToList(), UtcNow);
        // 80 bits each, shown in groups of four: XXXX-XXXX-XXXX-XXXX.
        return codes.Select(c => string.Join('-', c.Chunk(4).Select(g => new string(g)))).ToList();
    }

    public static string NormalizeRecoveryCode(string code) =>
        new string((code ?? string.Empty).Where(char.IsAsciiLetterOrDigit).ToArray()).ToUpperInvariant();

    /// <summary>The stored form of a (normalised) recovery code. 80 random bits need no slow hash.</summary>
    public static string HashRecoveryCode(string normalizedCode) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(normalizedCode)));

    private string AuthenticatorUri(string email, string secret)
    {
        var issuer = Uri.EscapeDataString(_options.Issuer);
        return string.Create(CultureInfo.InvariantCulture,
            $"otpauth://totp/{issuer}:{Uri.EscapeDataString(email)}?secret={secret}&issuer={issuer}&digits=6&period=30");
    }

    private static string FormatKey(string secret) =>
        string.Join(' ', secret.ToLowerInvariant().Chunk(4).Select(g => new string(g)));

    private static string? CleanName(string? name)
    {
        var trimmed = name?.Trim();
        return string.IsNullOrEmpty(trimmed) ? null : trimmed.Length > 200 ? trimmed[..200] : trimmed;
    }

    private static PasskeyInfo Info(UserPasskey p) => new(p.Id, p.Name, p.CreatedAt, p.LastUsedAt);

    private static Fido2 Fido(PasskeyRelyingParty relyingParty) => new(new Fido2Configuration
    {
        RPID = relyingParty.Id,
        RPName = relyingParty.Name,
        Origins = new HashSet<string>(StringComparer.Ordinal) { relyingParty.Origin }
    }, null!);
}
