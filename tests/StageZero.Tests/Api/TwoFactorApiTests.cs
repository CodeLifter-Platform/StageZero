using System.Net;
using System.Text.Json;
using Lifted.BlazorAuth.Basic.Models;
using Microsoft.EntityFrameworkCore;
using OtpNet;
using StageZero.Api;
using StageZero.Tests.Fakes;
using StageZero.Tests.Infrastructure;

namespace StageZero.Tests.Api;

/// <summary>
/// Two-factor sign-in through the real app (SQLite, or PostgreSQL on CI's second leg): the
/// password step hands out a challenge and no cookie; each factor finishes it; turning it on
/// ends other sessions; and what lands in the database is never a secret in the clear.
/// </summary>
[Collection(AppCollection.Name)]
public class TwoFactorApiTests
{
    private const string Email = "owner@example.com";
    private const string Security = "/api/settings/security";

    private static byte[] SecretFrom(SecurityEndpointsSetup setup) =>
        Base32Encoding.ToBytes(setup.SharedKey.Replace(" ", "").ToUpperInvariant());

    private sealed record SecurityEndpointsSetup(string SharedKey, string AuthenticatorUri);

    /// <summary>Signs in, turns two-factor on, and returns the signed-in client, the key and the codes.</summary>
    private static async Task<(HttpClient Client, byte[] Secret, IReadOnlyList<string> Codes)> EnableAsync(StageZeroApp app)
    {
        var client = await app.SignedInClientAsync(Email);
        var setup = await (await client.PostJsonAsync($"{Security}/authenticator")).ReadAsync<SecurityEndpointsSetup>();
        var secret = SecretFrom(setup);
        var enabled = await (await client.PostJsonAsync($"{Security}/two-factor/enable", new { code = new Totp(secret).ComputeTotp() }))
            .ReadAsync<SecurityEndpoints.RecoveryCodesResponse>();
        return (client, secret, enabled.RecoveryCodes);
    }

    private static async Task<AuthEndpoints.LoginResponse> PasswordStepAsync(HttpClient client) =>
        await (await client.PostJsonAsync("/api/auth/login", new { email = Email, password = TestApi.Password }))
            .ReadAsync<AuthEndpoints.LoginResponse>();

    [Fact]
    public async Task The_password_step_gives_a_challenge_and_no_session()
    {
        await using var app = new StageZeroApp();
        await EnableAsync(app);
        using var client = app.CreateApiClient();

        var login = await PasswordStepAsync(client);

        Assert.True(login.RequiresTwoFactor);
        Assert.Null(login.User);
        Assert.False(string.IsNullOrEmpty(login.TwoFactorToken));
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/ip/current")).StatusCode);
        Assert.Null((await (await client.GetAsync("/api/auth/session")).ReadAsync<AuthEndpoints.SessionResponse>()).User);
    }

    [Fact]
    public async Task A_recovery_code_signs_in_once()
    {
        await using var app = new StageZeroApp();
        var (_, _, codes) = await EnableAsync(app);
        using var client = app.CreateApiClient();

        var first = await client.PostJsonAsync("/api/auth/login/two-factor",
            new { twoFactorToken = (await PasswordStepAsync(client)).TwoFactorToken, recoveryCode = codes[0] });
        Assert.Equal(Email, (await first.ReadAsync<AuthEndpoints.SessionUser>()).Email);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/ip/history")).StatusCode);

        using var other = app.CreateApiClient();
        var again = await other.PostJsonAsync("/api/auth/login/two-factor",
            new { twoFactorToken = (await PasswordStepAsync(other)).TwoFactorToken, recoveryCode = codes[0] });
        Assert.Equal("That code is not valid.", await again.ProblemTitleAsync(HttpStatusCode.Unauthorized));
        Assert.Equal(HttpStatusCode.Unauthorized, (await other.GetAsync("/api/ip/history")).StatusCode);
    }

    [Fact]
    public async Task An_unknown_challenge_says_to_start_again()
    {
        await using var app = new StageZeroApp();
        var (_, secret, _) = await EnableAsync(app);
        using var client = app.CreateApiClient();

        var response = await client.PostJsonAsync("/api/auth/login/two-factor",
            new { twoFactorToken = "made-up", code = new Totp(secret).ComputeTotp() });

        await response.ProblemTitleAsync(HttpStatusCode.Unauthorized);
        using var problem = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.True(problem.RootElement.GetProperty("signInExpired").GetBoolean());
    }

    [Fact]
    public async Task Turning_two_factor_on_ends_other_sessions_but_not_this_one()
    {
        await using var app = new StageZeroApp();
        await TestData.AddUserAsync(app, Email, TestApi.Password);
        using var elsewhere = app.CreateApiClient();
        Assert.Equal(HttpStatusCode.OK, (await elsewhere.PostJsonAsync("/api/auth/login", new { email = Email, password = TestApi.Password })).StatusCode);
        using var here = app.CreateApiClient();
        await here.PostJsonAsync("/api/auth/login", new { email = Email, password = TestApi.Password });
        var setup = await (await here.PostJsonAsync($"{Security}/authenticator")).ReadAsync<SecurityEndpointsSetup>();

        var enabled = await here.PostJsonAsync($"{Security}/two-factor/enable", new { code = new Totp(SecretFrom(setup)).ComputeTotp() });

        Assert.Equal(HttpStatusCode.OK, enabled.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await here.GetAsync(Security)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await elsewhere.GetAsync(Security)).StatusCode);
        var status = await (await here.GetAsync(Security)).ReadAsync<SecurityEndpoints.SecurityView>();
        Assert.True(status.TwoFactorEnabled);
        Assert.Equal(10, status.RecoveryCodesLeft);
    }

    [Fact]
    public async Task A_wrong_code_does_not_turn_it_on()
    {
        await using var app = new StageZeroApp();
        using var client = await app.SignedInClientAsync(Email);
        await client.PostJsonAsync($"{Security}/authenticator");

        var response = await client.PostJsonAsync($"{Security}/two-factor/enable", new { code = "000000" });

        Assert.StartsWith("That code is not valid.", await response.ProblemTitleAsync(HttpStatusCode.BadRequest));
        Assert.False((await (await client.GetAsync(Security)).ReadAsync<SecurityEndpoints.SecurityView>()).TwoFactorEnabled);
    }

    [Fact]
    public async Task The_security_routes_refuse_a_caller_who_has_not_signed_in()
    {
        await using var app = new StageZeroApp();
        await TestData.AddUserAsync(app, Email, TestApi.Password);
        using var client = app.CreateApiClient();

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(Security)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostJsonAsync($"{Security}/authenticator")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostJsonAsync($"{Security}/two-factor/disable")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostJsonAsync($"{Security}/passkeys/options")).StatusCode);
    }

    [Fact]
    public async Task A_passkey_added_on_settings_finishes_a_sign_in()
    {
        // The canary: the browser's two WebAuthn calls, through the API as the web app makes them.
        await using var app = new StageZeroApp();
        var (client, _, _) = await EnableAsync(app);
        using var device = new SoftwarePasskey();
        var creation = await (await client.PostJsonAsync($"{Security}/passkeys/options")).Content.ReadAsStringAsync();
        var added = await (await client.PostJsonAsync($"{Security}/passkeys", new { credential = device.Create(creation), name = "Laptop" }))
            .ReadAsync<SecurityEndpoints.PasskeyView>();
        Assert.Equal("Laptop", added.Name);
        Assert.Matches("^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$", added.Id); // a UUID v7

        using var browser = app.CreateApiClient();
        var login = await PasswordStepAsync(browser);
        Assert.True(login.PasskeyAvailable);
        var request = await (await browser.PostJsonAsync("/api/auth/login/passkey/options", new { twoFactorToken = login.TwoFactorToken })).Content.ReadAsStringAsync();
        var signedIn = await browser.PostJsonAsync("/api/auth/login/passkey", new { twoFactorToken = login.TwoFactorToken, credential = device.Assert(request) });

        Assert.Equal(Email, (await signedIn.ReadAsync<AuthEndpoints.SessionUser>()).Email);
        Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync("/api/ip/history")).StatusCode);
    }

    [Fact]
    public async Task A_passkey_is_renamed_and_deleted_by_id_and_an_unknown_id_is_not_found()
    {
        await using var app = new StageZeroApp();
        using var client = await app.SignedInClientAsync(Email);
        using var device = new SoftwarePasskey();
        var creation = await (await client.PostJsonAsync($"{Security}/passkeys/options")).Content.ReadAsStringAsync();
        var added = await (await client.PostJsonAsync($"{Security}/passkeys", new { credential = device.Create(creation) }))
            .ReadAsync<SecurityEndpoints.PasskeyView>();

        var renamed = await (await client.PutJsonAsync($"{Security}/passkeys/{added.Id}", new { name = "Phone" })).ReadAsync<SecurityEndpoints.PasskeyView>();
        var missing = await client.DeleteAsync($"{Security}/passkeys/{Guid.CreateVersion7()}");
        var deleted = await client.DeleteAsync($"{Security}/passkeys/{added.Id}");

        Assert.Equal("Phone", renamed.Name);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        Assert.Empty((await (await client.GetAsync(Security)).ReadAsync<SecurityEndpoints.SecurityView>()).Passkeys);
    }

    [Fact]
    public async Task The_database_holds_no_secret_in_the_clear()
    {
        await using var app = new StageZeroApp();
        var (_, secret, codes) = await EnableAsync(app);

        await using var db = await app.CreateDbContextAsync();
        var user = await db.Users.AsNoTracking().SingleAsync();
        var hashes = await db.UserRecoveryCodes.AsNoTracking().Select(c => c.CodeHash).ToListAsync();

        Assert.StartsWith("CfDJ8", user.ProtectedAuthenticatorKey);
        Assert.DoesNotContain(Base32Encoding.ToString(secret).TrimEnd('='), user.ProtectedAuthenticatorKey!, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(10, hashes.Count);
        Assert.All(codes, code => Assert.DoesNotContain(hashes, h => h.Contains(code.Replace("-", ""), StringComparison.OrdinalIgnoreCase)));
    }
}
