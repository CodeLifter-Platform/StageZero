using System.ComponentModel.DataAnnotations;

namespace Lifted.BlazorAuth.Basic.Models;

/// <summary>
/// One recovery code: signs its user in once, in place of an authenticator code. Only a
/// SHA-256 digest is stored; the code itself is shown once, when the set is generated.
/// </summary>
public class UserRecoveryCode
{
    /// <summary>A UUID v7, minted on creation.</summary>
    [Key]
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public int UserId { get; set; }

    /// <summary>Lowercase hex SHA-256 of the normalised code (no dashes or spaces, upper case).</summary>
    [Required]
    [MaxLength(64)]
    public string CodeHash { get; set; } = string.Empty;

    public DateTime CreatedAt { get; set; }

    /// <summary>When it was redeemed. A used code never works again.</summary>
    public DateTime? UsedAt { get; set; }
}

/// <summary>
/// A WebAuthn credential (passkey or security key) registered to a user: the public key and
/// what the authenticator reported. The private key never leaves the device.
/// </summary>
public class UserPasskey
{
    /// <summary>A UUID v7, minted on creation. The id the API and UI use.</summary>
    [Key]
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public int UserId { get; set; }

    /// <summary>The authenticator's credential id. Unique across every user.</summary>
    [Required]
    [MaxLength(1023)]
    public byte[] CredentialId { get; set; } = [];

    /// <summary>The COSE-encoded public key.</summary>
    [Required]
    public byte[] PublicKey { get; set; } = [];

    /// <summary>The WebAuthn user handle the credential was made for (random, never personal data).</summary>
    [Required]
    [MaxLength(64)]
    public byte[] UserHandle { get; set; } = [];

    /// <summary>The authenticator's signature counter at the last use.</summary>
    public long SignCount { get; set; }

    /// <summary>Comma-separated transports the browser reported (usb, nfc, ble, internal, hybrid).</summary>
    [MaxLength(200)]
    public string? Transports { get; set; }

    public Guid AaGuid { get; set; }

    public bool IsBackupEligible { get; set; }

    public bool IsBackedUp { get; set; }

    [Required]
    [MaxLength(200)]
    public string Name { get; set; } = string.Empty;

    public DateTime CreatedAt { get; set; }

    public DateTime? LastUsedAt { get; set; }
}

/// <summary>Where passkeys are made and used: the WebAuthn relying party for this request.</summary>
/// <param name="Id">The RP id: the host name the browser is on, without scheme or port (e.g. <c>dns.example.com</c>).</param>
/// <param name="Name">Shown by the authenticator when a passkey is made.</param>
/// <param name="Origin">The exact origin the browser reports (<c>https://dns.example.com</c>).</param>
public sealed record PasskeyRelyingParty(string Id, string Name, string Origin);

/// <summary>What an authenticator app needs: the key to type in, or the link that adds it.</summary>
public sealed record AuthenticatorSetup(string SharedKey, string AuthenticatorUri);

public sealed record PasskeyInfo(Guid Id, string Name, DateTime CreatedAt, DateTime? LastUsedAt);

/// <summary>A user's two-factor state, for an account page.</summary>
public sealed record TwoFactorStatus(
    bool Enabled,
    bool HasAuthenticator,
    int RecoveryCodesLeft,
    IReadOnlyList<PasskeyInfo> Passkeys);

/// <summary>The second factor offered at sign-in.</summary>
public abstract record TwoFactorProof
{
    private TwoFactorProof() { }

    /// <summary>A six-digit code from the authenticator app.</summary>
    public sealed record AuthenticatorCode(string Code) : TwoFactorProof;

    /// <summary>One of the account's single-use recovery codes.</summary>
    public sealed record RecoveryCode(string Code) : TwoFactorProof;

    /// <summary>A WebAuthn assertion (the browser's credential, as JSON) for the challenge's own options.</summary>
    public sealed record Passkey(string AssertionJson, PasskeyRelyingParty RelyingParty) : TwoFactorProof;
}

/// <summary>A result for the account-management calls: done, or why not, in words for the user.</summary>
public sealed record TwoFactorResult<T>(bool Success, T? Value, string? ErrorMessage)
{
    public static TwoFactorResult<T> Ok(T value) => new(true, value, null);
    public static TwoFactorResult<T> Fail(string error) => new(false, default, error);
}
