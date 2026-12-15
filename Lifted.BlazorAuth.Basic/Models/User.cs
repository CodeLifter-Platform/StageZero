using System.ComponentModel.DataAnnotations;

namespace Lifted.BlazorAuth.Basic.Models;

/// <summary>
/// User entity for email/password authentication.
/// </summary>
public class User
{
    [Key]
    public int Id { get; set; }

    [Required]
    [MaxLength(255)]
    public string Email { get; set; } = string.Empty;

    [Required]
    public string PasswordHash { get; set; } = string.Empty;

    public bool EmailVerified { get; set; } = false;

    [MaxLength(10)]
    public string? EmailVerificationCode { get; set; }

    public DateTime? EmailVerificationCodeExpiry { get; set; }

    [MaxLength(10)]
    public string? PasswordResetCode { get; set; }

    public DateTime? PasswordResetCodeExpiry { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public DateTime? LastLoginAt { get; set; }

    public bool IsActive { get; set; } = true;

    public bool RequiresPasswordChange { get; set; } = false;

    /// <summary>Wrong passwords in a row. Reaching the limit locks the account for a while.</summary>
    public int FailedLoginCount { get; set; }

    /// <summary>Until when sign-in is refused after too many wrong passwords.</summary>
    public DateTime? LockoutEndsAt { get; set; }

    /// <summary>Wrong guesses at the current reset code; at the limit the code is void.</summary>
    public int PasswordResetAttempts { get; set; }

    /// <summary>Wrong guesses at the current verification code; at the limit the code is void.</summary>
    public int EmailVerificationAttempts { get; set; }

    /// <summary>
    /// Sign-in needs a second factor after the password: an authenticator code, a recovery
    /// code or a passkey. Turned on only by verifying a code from the authenticator app.
    /// </summary>
    public bool TwoFactorEnabled { get; set; }

    /// <summary>
    /// The authenticator app's shared secret, encrypted with ASP.NET Data Protection
    /// (<c>TwoFactorService</c>). Never the secret itself: a copy of the database alone doesn't
    /// give it away. Null until an authenticator is set up.
    /// </summary>
    public string? ProtectedAuthenticatorKey { get; set; }

    /// <summary>The last 30-second step an authenticator code was accepted for, so one code can't be used twice.</summary>
    public long? AuthenticatorLastUsedStep { get; set; }
}

/// <summary>
/// Authentication result returned from login attempts.
/// </summary>
public class AuthResult
{
    public bool Success { get; set; }
    public User? User { get; set; }
    public string? ErrorMessage { get; set; }

    /// <summary>
    /// The password was right, but the account has two-factor sign-in: nobody is signed in
    /// yet. Send <see cref="TwoFactorToken"/> back with the second factor
    /// (<c>IAuthService.CompleteTwoFactorAsync</c>). <see cref="Success"/> is false.
    /// </summary>
    public bool RequiresTwoFactor { get; set; }

    /// <summary>The short-lived, single-use challenge for the second step. Only with <see cref="RequiresTwoFactor"/>.</summary>
    public string? TwoFactorToken { get; set; }

    /// <summary>The account has a passkey, so the second step can offer "Use a passkey".</summary>
    public bool PasskeyAvailable { get; set; }

    /// <summary>
    /// The second step's challenge is gone (expired, used, or voided by wrong answers): start
    /// again from the password.
    /// </summary>
    public bool SignInExpired { get; set; }

    public static AuthResult Succeeded(User user) => new() { Success = true, User = user };
    public static AuthResult Failed(string error) => new() { Success = false, ErrorMessage = error };

    public static AuthResult TwoFactorRequired(string token, bool passkeyAvailable) => new()
    {
        Success = false,
        RequiresTwoFactor = true,
        TwoFactorToken = token,
        PasskeyAvailable = passkeyAvailable,
        ErrorMessage = "Enter your two-factor code to finish signing in."
    };

    public static AuthResult Expired() => new()
    {
        Success = false,
        SignInExpired = true,
        ErrorMessage = "This sign-in has expired. Enter your password again."
    };
}

