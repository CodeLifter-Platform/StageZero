using Lifted.BlazorAuth.Basic.Models;
using Lifted.BlazorAuth.Basic.Services;

namespace StageZero.Api;

/// <summary>
/// Settings → Sign-in security: two-factor sign-in for the signed-in operator. An
/// authenticator app turns it on; recovery codes and passkeys are the other ways through the
/// second step. Every rule is the auth library's (<see cref="TwoFactorService"/>); this only
/// carries it over HTTP, always for the current user, never one named in a request.
/// </summary>
public static class SecurityEndpoints
{
    public static void MapSecurityEndpoints(this IEndpointRouteBuilder api)
    {
        var security = api.MapGroup("/settings/security").RequireAuthorization(Session.OperatorPolicy).WithUserFacingErrors();

        security.MapGet("/", async (IAuthService auth, ITwoFactorService twoFactor) =>
            SecurityView.From(await twoFactor.GetStatusAsync(await CurrentUserIdAsync(auth))));

        // POST: the first call makes the key. The key is in this response only while setting up.
        security.MapPost("/authenticator", async (IAuthService auth, ITwoFactorService twoFactor) =>
            Unwrap(await twoFactor.GetAuthenticatorSetupAsync(await CurrentUserIdAsync(auth))));

        security.MapPost("/two-factor/enable", async (CodeRequest request, HttpContext http, IAuthService auth, ITwoFactorService twoFactor) =>
        {
            var userId = await CurrentUserIdAsync(auth);
            var codes = Unwrap(await twoFactor.EnableAsync(userId, request.Code ?? string.Empty));
            await ReissueAsync(http, auth, userId); // every other session ends
            return new RecoveryCodesResponse(codes);
        });

        security.MapPost("/two-factor/disable", async (HttpContext http, IAuthService auth, ITwoFactorService twoFactor) =>
        {
            var userId = await CurrentUserIdAsync(auth);
            await twoFactor.DisableAsync(userId);
            await ReissueAsync(http, auth, userId);
            return Results.NoContent();
        });

        security.MapPost("/two-factor/reset-authenticator", async (HttpContext http, IAuthService auth, ITwoFactorService twoFactor) =>
        {
            var userId = await CurrentUserIdAsync(auth);
            await twoFactor.ResetAuthenticatorAsync(userId);
            await ReissueAsync(http, auth, userId);
            return Results.NoContent();
        });

        security.MapPost("/recovery-codes", async (IAuthService auth, ITwoFactorService twoFactor) =>
            new RecoveryCodesResponse(Unwrap(await twoFactor.RegenerateRecoveryCodesAsync(await CurrentUserIdAsync(auth)))));

        security.MapPost("/passkeys/options", async (HttpContext http, IAuthService auth, ITwoFactorService twoFactor) =>
            Results.Content(
                Unwrap(await twoFactor.BeginPasskeyRegistrationAsync(await CurrentUserIdAsync(auth), Passkeys.RelyingParty(http))),
                "application/json"));

        security.MapPost("/passkeys", async (AddPasskeyRequest request, HttpContext http, IAuthService auth, ITwoFactorService twoFactor) =>
            PasskeyView.From(Unwrap(await twoFactor.CompletePasskeyRegistrationAsync(
                await CurrentUserIdAsync(auth), request.Credential ?? string.Empty, Passkeys.RelyingParty(http), request.Name))));

        security.MapPut("/passkeys/{id:guid}", async (Guid id, RenamePasskeyRequest request, IAuthService auth, ITwoFactorService twoFactor) =>
            PasskeyView.From(Unwrap(await twoFactor.RenamePasskeyAsync(await CurrentUserIdAsync(auth), id, request.Name ?? string.Empty))));

        security.MapDelete("/passkeys/{id:guid}", async (Guid id, IAuthService auth, ITwoFactorService twoFactor) =>
            await twoFactor.DeletePasskeyAsync(await CurrentUserIdAsync(auth), id)
                ? Results.NoContent()
                : Results.Problem(title: "That passkey no longer exists.", statusCode: StatusCodes.Status404NotFound));
    }

    // ── contracts ────────────────────────────────────────────────

    public sealed record SecurityView(bool TwoFactorEnabled, bool HasAuthenticator, int RecoveryCodesLeft, IReadOnlyList<PasskeyView> Passkeys)
    {
        public static SecurityView From(TwoFactorStatus status) =>
            new(status.Enabled, status.HasAuthenticator, status.RecoveryCodesLeft, status.Passkeys.Select(PasskeyView.From).ToList());
    }

    /// <param name="Id">The passkey's UUID, lowercase.</param>
    public sealed record PasskeyView(string Id, string Name, DateTime CreatedAt, DateTime? LastUsedAt)
    {
        public static PasskeyView From(PasskeyInfo info) => new(info.Id.ToString("D"), info.Name, info.CreatedAt, info.LastUsedAt);
    }

    public sealed record CodeRequest(string Code);

    /// <summary>Shown once. Empty when turning two-factor on kept an earlier, unused set.</summary>
    public sealed record RecoveryCodesResponse(IReadOnlyList<string> RecoveryCodes);

    /// <param name="Credential">The browser's new <c>PublicKeyCredential</c>, serialised as WebAuthn JSON.</param>
    public sealed record AddPasskeyRequest(string Credential, string? Name);

    public sealed record RenamePasskeyRequest(string Name);

    // ── helpers ──────────────────────────────────────────────────

    private static async Task<int> CurrentUserIdAsync(IAuthService auth) =>
        (await auth.GetCurrentUserAsync())?.Id
        ?? throw new Services.UserFacingException("Sign in again.", StatusCodes.Status401Unauthorized);

    private static T Unwrap<T>(TwoFactorResult<T> result) =>
        result.Success && result.Value is not null
            ? result.Value
            : throw new Services.UserFacingException(result.ErrorMessage ?? "That didn't work. Try again.");

    /// <summary>Two-factor on or off changes the session stamp; this session carries on with a new cookie.</summary>
    private static async Task ReissueAsync(HttpContext http, IAuthService auth, int userId)
    {
        if (await auth.ResumeAsync(userId) && await auth.GetCurrentUserAsync() is { } user)
        {
            await Session.SignInAsync(http, user);
        }
    }
}

/// <summary>The WebAuthn relying party for the request: the host name the browser is on.</summary>
public static class Passkeys
{
    public const string RelyingPartyName = "StageZero";

    /// <summary>
    /// The host and scheme as this request arrived (behind Cloudflare, after the forwarded
    /// headers): a passkey works on the hostname it was made on. A forged Host header gains
    /// nothing, because the browser signs the origin it is really on.
    /// </summary>
    public static PasskeyRelyingParty RelyingParty(HttpContext http)
    {
        var request = http.Request;
        return new PasskeyRelyingParty(request.Host.Host, RelyingPartyName, $"{request.Scheme}://{request.Host.Value}");
    }
}
