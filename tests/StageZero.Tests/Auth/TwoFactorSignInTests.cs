using Lifted.BlazorAuth.Basic.Models;
using Lifted.BlazorAuth.Basic.Services;
using Microsoft.Extensions.Time.Testing;
using OtpNet;
using StageZero.Tests.Fakes;

namespace StageZero.Tests.Auth;

/// <summary>
/// Two-factor sign-in (Lifted.BlazorAuth.Basic): with it on, a correct password earns only a
/// short-lived, single-use challenge, and one of three factors must answer it. Each factor
/// works, nothing gets around the password, and wrong answers hit the same lockout and
/// per-address throttle as wrong passwords.
/// </summary>
public class TwoFactorSignInTests : IDisposable
{
    private const string Email = "owner@example.com";
    private const string Password = "correct horse battery";
    private static readonly PasskeyRelyingParty Rp = new("localhost", "StageZero", "http://localhost");

    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 12, 14, 12, 0, 0, TimeSpan.Zero));
    private readonly InMemoryUsers _users = new();
    private readonly TestAuthWorld _world;
    private readonly SoftwarePasskey _device = new();
    private int _userId;
    private byte[] _secret = [];
    private IReadOnlyList<string> _recoveryCodes = [];

    public TwoFactorSignInTests()
    {
        _world = new TestAuthWorld(_users, _time);
    }

    public void Dispose() => _device.Dispose();

    /// <summary>An account with two-factor turned on the real way: set up, then verified with a code.</summary>
    private async Task<int> AddUserWithTwoFactorAsync(string email = Email)
    {
        var user = await _users.InsertAsync(new User { Email = email, PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password), EmailVerified = true });
        var twoFactor = _world.TwoFactor();
        var setup = (await twoFactor.GetAuthenticatorSetupAsync(user.Id)).Value!;
        var secret = Base32Encoding.ToBytes(setup.SharedKey.Replace(" ", "").ToUpperInvariant());
        var enabled = await twoFactor.EnableAsync(user.Id, Code(secret));
        Assert.True(enabled.Success, enabled.ErrorMessage);
        _time.Advance(TimeSpan.FromSeconds(30)); // the enabling code's step is spent
        if (email == Email)
        {
            _userId = user.Id;
            _secret = secret;
            _recoveryCodes = enabled.Value!;
        }

        return user.Id;
    }

    private string Code(byte[] secret, TimeSpan? offset = null) =>
        new Totp(secret).ComputeTotp((_time.GetUtcNow() + (offset ?? TimeSpan.Zero)).UtcDateTime);

    private async Task<string> PasswordStepAsync(AuthService auth)
    {
        var result = await auth.LoginAsync(Email, Password);
        Assert.True(result.RequiresTwoFactor);
        return result.TwoFactorToken!;
    }

    private async Task AddPasskeyAsync(int userId, SoftwarePasskey device)
    {
        var twoFactor = _world.TwoFactor();
        var options = (await twoFactor.BeginPasskeyRegistrationAsync(userId, Rp)).Value!;
        var added = await twoFactor.CompletePasskeyRegistrationAsync(userId, device.Create(options), Rp, "Laptop");
        Assert.True(added.Success, added.ErrorMessage);
    }

    // ─── the password step ──────────────────────────────────────

    [Fact]
    public async Task With_two_factor_on_a_correct_password_signs_nobody_in()
    {
        await AddUserWithTwoFactorAsync();
        var auth = _world.Auth();

        var result = await auth.LoginAsync(Email, Password);

        Assert.False(result.Success);
        Assert.Null(result.User);
        Assert.True(result.RequiresTwoFactor);
        Assert.False(string.IsNullOrEmpty(result.TwoFactorToken));
        Assert.False(auth.IsAuthenticated);
    }

    [Fact]
    public async Task A_wrong_password_never_reaches_the_second_step()
    {
        await AddUserWithTwoFactorAsync();

        var result = await _world.Auth().LoginAsync(Email, "not the password");

        Assert.False(result.RequiresTwoFactor);
        Assert.Null(result.TwoFactorToken);
    }

    [Fact]
    public async Task A_made_up_challenge_is_refused_even_with_a_right_code()
    {
        await AddUserWithTwoFactorAsync();
        var auth = _world.Auth();

        var result = await auth.CompleteTwoFactorAsync("not-a-real-challenge", new TwoFactorProof.AuthenticatorCode(Code(_secret)));

        Assert.False(result.Success);
        Assert.True(result.SignInExpired);
        Assert.False(auth.IsAuthenticated);
    }

    [Fact]
    public async Task A_correct_password_does_not_clear_earlier_failures()
    {
        // Otherwise a known password would buy unlimited guesses at the second factor.
        await AddUserWithTwoFactorAsync();
        var auth = _world.Auth();
        await auth.LoginAsync(Email, "wrong one");
        await auth.LoginAsync(Email, "wrong two");

        await PasswordStepAsync(auth);

        Assert.Equal(2, _users.All.Single().FailedLoginCount);
    }

    // ─── each factor ────────────────────────────────────────────

    [Fact]
    public async Task An_authenticator_code_finishes_the_sign_in()
    {
        await AddUserWithTwoFactorAsync();
        var auth = _world.Auth();
        var token = await PasswordStepAsync(auth);

        var result = await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.AuthenticatorCode(Code(_secret)));

        Assert.True(result.Success, result.ErrorMessage);
        Assert.Equal(Email, result.User!.Email);
        Assert.True(auth.IsAuthenticated);
        Assert.NotNull(_users.All.Single().LastLoginAt);
    }

    [Fact]
    public async Task A_code_from_the_previous_step_is_accepted_for_clock_drift()
    {
        await AddUserWithTwoFactorAsync();
        _time.Advance(TimeSpan.FromSeconds(30)); // so the previous step isn't the one spent turning it on
        var auth = _world.Auth();
        var token = await PasswordStepAsync(auth);

        var result = await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.AuthenticatorCode(Code(_secret, TimeSpan.FromSeconds(-30))));

        Assert.True(result.Success, result.ErrorMessage);
    }

    [Fact]
    public async Task An_authenticator_code_works_only_once()
    {
        await AddUserWithTwoFactorAsync();
        var code = Code(_secret);
        var first = _world.Auth();
        Assert.True((await first.CompleteTwoFactorAsync(await PasswordStepAsync(first), new TwoFactorProof.AuthenticatorCode(code))).Success);

        var second = _world.Auth();
        var replay = await second.CompleteTwoFactorAsync(await PasswordStepAsync(second), new TwoFactorProof.AuthenticatorCode(code));

        Assert.False(replay.Success);
        Assert.False(second.IsAuthenticated);
    }

    [Fact]
    public async Task A_recovery_code_finishes_the_sign_in_once_and_only_once()
    {
        await AddUserWithTwoFactorAsync();
        var code = _recoveryCodes[3];

        var first = _world.Auth();
        var signedIn = await first.CompleteTwoFactorAsync(await PasswordStepAsync(first), new TwoFactorProof.RecoveryCode(code.ToLowerInvariant().Replace("-", " ")));
        var second = _world.Auth();
        var again = await second.CompleteTwoFactorAsync(await PasswordStepAsync(second), new TwoFactorProof.RecoveryCode(code));

        Assert.True(signedIn.Success, signedIn.ErrorMessage);
        Assert.False(again.Success);
        Assert.Equal(_recoveryCodes.Count - 1, (await _world.TwoFactor().GetStatusAsync(_userId)).RecoveryCodesLeft);
    }

    [Fact]
    public async Task A_passkey_finishes_the_sign_in()
    {
        await AddUserWithTwoFactorAsync();
        await AddPasskeyAsync(_userId, _device);
        var auth = _world.Auth();
        var login = await auth.LoginAsync(Email, Password);
        Assert.True(login.PasskeyAvailable);

        var options = await _world.TwoFactor().GetPasskeyAssertionOptionsAsync(login.TwoFactorToken!, Rp);
        var result = await auth.CompleteTwoFactorAsync(login.TwoFactorToken!, new TwoFactorProof.Passkey(_device.Assert(options!), Rp));

        Assert.True(result.Success, result.ErrorMessage);
        Assert.True(auth.IsAuthenticated);
        Assert.NotNull(_world.Store.Passkeys.Single().LastUsedAt);
    }

    [Fact]
    public async Task Someone_elses_passkey_does_not_answer_your_challenge()
    {
        await AddUserWithTwoFactorAsync();
        await AddPasskeyAsync(_userId, _device);
        var otherId = await AddUserWithTwoFactorAsync("other@example.com");
        using var othersDevice = new SoftwarePasskey();
        await AddPasskeyAsync(otherId, othersDevice);

        var auth = _world.Auth();
        var token = await PasswordStepAsync(auth);
        var options = await _world.TwoFactor().GetPasskeyAssertionOptionsAsync(token, Rp);
        // The other account's device signs this challenge with its own (registered) credential.
        var result = await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.Passkey(othersDevice.Assert(options!), Rp));

        Assert.False(result.Success);
        Assert.False(auth.IsAuthenticated);
        Assert.Equal(1, _users.All.Single(u => u.Id == _userId).FailedLoginCount);
    }

    [Fact]
    public async Task A_passkey_assertion_for_another_site_is_refused()
    {
        await AddUserWithTwoFactorAsync();
        await AddPasskeyAsync(_userId, _device);
        var auth = _world.Auth();
        var token = await PasswordStepAsync(auth);
        var options = await _world.TwoFactor().GetPasskeyAssertionOptionsAsync(token, Rp);

        var result = await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.Passkey(_device.Assert(options!, rpIdOverride: "evil.example"), Rp));

        Assert.False(result.Success);
    }

    [Fact]
    public async Task A_passkey_needs_options_from_this_challenge()
    {
        await AddUserWithTwoFactorAsync();
        await AddPasskeyAsync(_userId, _device);
        var auth = _world.Auth();
        var firstToken = await PasswordStepAsync(auth);
        var firstOptions = await _world.TwoFactor().GetPasskeyAssertionOptionsAsync(firstToken, Rp);
        var secondToken = await PasswordStepAsync(auth);

        // Signed for the first challenge's options, offered to the second challenge.
        var result = await auth.CompleteTwoFactorAsync(secondToken, new TwoFactorProof.Passkey(_device.Assert(firstOptions!), Rp));

        Assert.False(result.Success);
    }

    // ─── the challenge ──────────────────────────────────────────

    [Fact]
    public async Task A_challenge_expires_after_five_minutes()
    {
        await AddUserWithTwoFactorAsync();
        var auth = _world.Auth();
        var token = await PasswordStepAsync(auth);

        _time.Advance(InMemoryTwoFactorChallengeStore.Lifetime + TimeSpan.FromSeconds(1));
        var result = await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.AuthenticatorCode(Code(_secret)));

        Assert.False(result.Success);
        Assert.True(result.SignInExpired);
    }

    [Fact]
    public async Task A_challenge_signs_in_once()
    {
        await AddUserWithTwoFactorAsync();
        var auth = _world.Auth();
        var token = await PasswordStepAsync(auth);
        Assert.True((await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.RecoveryCode(_recoveryCodes[0]))).Success);

        var reused = await _world.Auth().CompleteTwoFactorAsync(token, new TwoFactorProof.RecoveryCode(_recoveryCodes[1]));

        Assert.False(reused.Success);
        Assert.True(reused.SignInExpired);
    }

    // ─── wrong answers ──────────────────────────────────────────

    [Fact]
    public async Task Wrong_codes_lock_the_account_like_wrong_passwords()
    {
        await AddUserWithTwoFactorAsync();
        var auth = _world.Auth();
        var token = await PasswordStepAsync(auth);

        AuthResult last = null!;
        for (var i = 0; i < AuthService.MaxFailedLogins; i++)
        {
            last = await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.AuthenticatorCode("000000"));
        }

        Assert.Contains("locked", last.ErrorMessage);
        Assert.NotNull(_users.All.Single().LockoutEndsAt);

        // Locked: not even the password step works, nor a right code on a new challenge.
        var locked = await _world.Auth().LoginAsync(Email, Password);
        Assert.False(locked.RequiresTwoFactor);
        Assert.Contains("locked", locked.ErrorMessage);
    }

    [Fact]
    public async Task Fewer_wrong_answers_than_the_limit_leave_the_challenge_usable()
    {
        await AddUserWithTwoFactorAsync();
        var auth = _world.Auth();
        var token = await PasswordStepAsync(auth);
        for (var i = 0; i < AuthService.MaxCodeAttempts - 1; i++)
        {
            await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.RecoveryCode("AAAA-AAAA-AAAA-AAAA"));
        }

        Assert.True((await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.AuthenticatorCode(Code(_secret)))).Success);

        // A fresh challenge after a full success starts the count again.
        Assert.Equal(0, _users.All.Single().FailedLoginCount);
    }

    [Fact]
    public async Task A_right_code_after_the_lockout_still_fails()
    {
        await AddUserWithTwoFactorAsync();
        var auth = _world.Auth();
        var token = await PasswordStepAsync(auth);
        for (var i = 0; i < AuthService.MaxFailedLogins; i++)
        {
            await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.AuthenticatorCode("000000"));
        }

        var result = await auth.CompleteTwoFactorAsync(token, new TwoFactorProof.AuthenticatorCode(Code(_secret)));

        Assert.False(result.Success);
        Assert.False(auth.IsAuthenticated);
    }

    [Fact]
    public async Task Wrong_codes_count_against_the_callers_address()
    {
        await AddUserWithTwoFactorAsync();
        var throttle = new AuthThrottle(_time);
        var world = new TestAuthWorld(_users, _time, throttle);
        for (var i = 0; i < AuthThrottle.MaxFailures; i++)
        {
            throttle.RecordFailure(AuthThrottleScope.Login, "203.0.113.10");
        }

        var auth = world.Auth(address: "203.0.113.10");
        var result = await auth.CompleteTwoFactorAsync("whatever", new TwoFactorProof.AuthenticatorCode(Code(_secret)));

        Assert.False(result.Success);
        Assert.StartsWith("Too many attempts", result.ErrorMessage);
    }

    // ─── turning it on, off, and the codes ──────────────────────

    [Fact]
    public async Task Two_factor_turns_on_only_with_a_right_code()
    {
        var user = await _users.InsertAsync(new User { Email = Email, PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password) });
        var twoFactor = _world.TwoFactor();
        await twoFactor.GetAuthenticatorSetupAsync(user.Id);

        var refused = await twoFactor.EnableAsync(user.Id, "123456");

        Assert.False(refused.Success);
        Assert.False(_users.All.Single().TwoFactorEnabled);
        Assert.False((await _world.Auth().LoginAsync(Email, Password)).RequiresTwoFactor);
    }

    [Fact]
    public async Task Turning_it_on_gives_ten_recovery_codes_and_hides_the_key()
    {
        await AddUserWithTwoFactorAsync();

        Assert.Equal(10, _recoveryCodes.Count);
        Assert.All(_recoveryCodes, c => Assert.Matches("^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$", c));
        Assert.Equal(10, _recoveryCodes.Distinct().Count());
        Assert.False((await _world.TwoFactor().GetAuthenticatorSetupAsync(_userId)).Success);
    }

    [Fact]
    public async Task New_recovery_codes_void_the_old_ones()
    {
        await AddUserWithTwoFactorAsync();
        var fresh = (await _world.TwoFactor().RegenerateRecoveryCodesAsync(_userId)).Value!;

        var auth = _world.Auth();
        var old = await auth.CompleteTwoFactorAsync(await PasswordStepAsync(auth), new TwoFactorProof.RecoveryCode(_recoveryCodes[0]));
        var current = await auth.CompleteTwoFactorAsync(await PasswordStepAsync(auth), new TwoFactorProof.RecoveryCode(fresh[0]));

        Assert.False(old.Success);
        Assert.True(current.Success, current.ErrorMessage);
    }

    [Fact]
    public async Task Turning_it_off_lets_the_password_sign_in_again()
    {
        await AddUserWithTwoFactorAsync();

        await _world.TwoFactor().DisableAsync(_userId);
        var result = await _world.Auth().LoginAsync(Email, Password);

        Assert.True(result.Success);
        Assert.False(result.RequiresTwoFactor);
    }

    [Fact]
    public async Task Resetting_the_authenticator_turns_it_off_and_changes_the_key()
    {
        await AddUserWithTwoFactorAsync();
        var twoFactor = _world.TwoFactor();

        await twoFactor.ResetAuthenticatorAsync(_userId);
        var setup = (await twoFactor.GetAuthenticatorSetupAsync(_userId)).Value!;
        var newSecret = Base32Encoding.ToBytes(setup.SharedKey.Replace(" ", "").ToUpperInvariant());

        Assert.False(_users.All.Single().TwoFactorEnabled);
        Assert.NotEqual(_secret, newSecret);
        Assert.False((await twoFactor.EnableAsync(_userId, Code(_secret))).Success);
        Assert.True((await twoFactor.EnableAsync(_userId, Code(newSecret))).Success);
    }

    [Fact]
    public async Task The_setup_link_carries_the_issuer_and_the_key()
    {
        var user = await _users.InsertAsync(new User { Email = Email, PasswordHash = "x" });

        var setup = (await _world.TwoFactor().GetAuthenticatorSetupAsync(user.Id)).Value!;

        Assert.StartsWith("otpauth://totp/StageZero:owner%40example.com?secret=", setup.AuthenticatorUri);
        Assert.Contains(setup.SharedKey.Replace(" ", "").ToUpperInvariant(), setup.AuthenticatorUri);
        Assert.Contains("issuer=StageZero", setup.AuthenticatorUri);
    }

    // ─── secrets at rest ────────────────────────────────────────

    [Fact]
    public async Task The_authenticator_key_is_stored_encrypted()
    {
        await AddUserWithTwoFactorAsync();
        var stored = _users.All.Single().ProtectedAuthenticatorKey!;

        Assert.StartsWith("CfDJ8", stored); // a Data Protection payload
        Assert.DoesNotContain(Base32Encoding.ToString(_secret).TrimEnd('='), stored);
    }

    [Fact]
    public async Task Recovery_codes_are_stored_as_digests_only()
    {
        await AddUserWithTwoFactorAsync();

        var stored = _world.Store.RecoveryCodes.Select(c => c.CodeHash).ToList();

        Assert.Equal(10, stored.Count);
        Assert.All(stored, h => Assert.Matches("^[0-9a-f]{64}$", h));
        foreach (var code in _recoveryCodes)
        {
            Assert.DoesNotContain(TwoFactorService.NormalizeRecoveryCode(code), stored);
        }
    }

    // ─── passkeys ───────────────────────────────────────────────

    [Fact]
    public async Task A_passkey_can_be_renamed_and_deleted_only_by_its_owner()
    {
        await AddUserWithTwoFactorAsync();
        await AddPasskeyAsync(_userId, _device);
        var otherId = await AddUserWithTwoFactorAsync("other@example.com");
        var twoFactor = _world.TwoFactor();
        var id = _world.Store.Passkeys.Single().Id;

        Assert.False((await twoFactor.RenamePasskeyAsync(otherId, id, "Mine now")).Success);
        Assert.False(await twoFactor.DeletePasskeyAsync(otherId, id));
        Assert.Equal("Phone", (await twoFactor.RenamePasskeyAsync(_userId, id, "  Phone  ")).Value!.Name);
        Assert.True(await twoFactor.DeletePasskeyAsync(_userId, id));
        Assert.Empty(_world.Store.Passkeys);
    }

    [Fact]
    public async Task A_passkey_registration_needs_its_own_options()
    {
        var user = await _users.InsertAsync(new User { Email = Email, PasswordHash = "x" });
        var twoFactor = _world.TwoFactor();
        var options = (await twoFactor.BeginPasskeyRegistrationAsync(user.Id, Rp)).Value!;
        var credential = _device.Create(options);
        Assert.True((await twoFactor.CompletePasskeyRegistrationAsync(user.Id, credential, Rp, null)).Success);

        // The same answer again: its options were used up.
        var replay = await twoFactor.CompletePasskeyRegistrationAsync(user.Id, credential, Rp, null);

        Assert.False(replay.Success);
        Assert.Single(_world.Store.Passkeys);
        Assert.Equal("Passkey 1", _world.Store.Passkeys.Single().Name);
    }
}
