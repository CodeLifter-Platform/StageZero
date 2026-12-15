using System.Buffers.Binary;
using System.Formats.Cbor;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace StageZero.Tests.Fakes;

/// <summary>
/// A WebAuthn authenticator in software: one ES256 key pair, answering creation and request
/// options the way a browser and a platform authenticator would, so passkey registration and
/// sign-in are tested end to end (Fido2NetLib's real verification), not mocked.
/// </summary>
internal sealed class SoftwarePasskey : IDisposable
{
    private readonly ECDsa _key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    private uint _counter;

    public SoftwarePasskey(string origin = "http://localhost")
    {
        Origin = origin;
    }

    public string Origin { get; }

    public byte[] CredentialId { get; } = RandomNumberGenerator.GetBytes(32);

    /// <summary>The user handle from the creation options, sent back with every assertion.</summary>
    public byte[]? UserHandle { get; private set; }

    /// <summary>Answers <c>navigator.credentials.create</c> options: the credential, as WebAuthn JSON.</summary>
    public string Create(string creationOptionsJson)
    {
        var options = JsonNode.Parse(creationOptionsJson)!;
        var rpId = options["rp"]!["id"]!.GetValue<string>();
        UserHandle = FromBase64Url(options["user"]!["id"]!.GetValue<string>());
        var clientData = ClientData("webauthn.create", options["challenge"]!.GetValue<string>());

        var authData = AuthenticatorData(rpId, flags: 0x01 | 0x04 | 0x40, attestedCredential: AttestedCredentialData());

        var attestation = new CborWriter();
        attestation.WriteStartMap(3);
        attestation.WriteTextString("fmt");
        attestation.WriteTextString("none");
        attestation.WriteTextString("attStmt");
        attestation.WriteStartMap(0);
        attestation.WriteEndMap();
        attestation.WriteTextString("authData");
        attestation.WriteByteString(authData);
        attestation.WriteEndMap();

        return JsonSerializer.Serialize(new
        {
            id = ToBase64Url(CredentialId),
            rawId = ToBase64Url(CredentialId),
            type = "public-key",
            response = new
            {
                attestationObject = ToBase64Url(attestation.Encode()),
                clientDataJSON = ToBase64Url(clientData),
                transports = new[] { "internal" }
            },
            clientExtensionResults = new { }
        });
    }

    /// <summary>Answers <c>navigator.credentials.get</c> options: the assertion, as WebAuthn JSON.</summary>
    public string Assert(string requestOptionsJson, string? rpIdOverride = null)
    {
        var options = JsonNode.Parse(requestOptionsJson)!;
        var rpId = rpIdOverride ?? options["rpId"]!.GetValue<string>();
        var clientData = ClientData("webauthn.get", options["challenge"]!.GetValue<string>());

        var authData = AuthenticatorData(rpId, flags: 0x01 | 0x04, attestedCredential: null);
        var signed = authData.Concat(SHA256.HashData(clientData)).ToArray();
        var signature = _key.SignData(signed, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);

        return JsonSerializer.Serialize(new
        {
            id = ToBase64Url(CredentialId),
            rawId = ToBase64Url(CredentialId),
            type = "public-key",
            response = new
            {
                authenticatorData = ToBase64Url(authData),
                clientDataJSON = ToBase64Url(clientData),
                signature = ToBase64Url(signature),
                userHandle = UserHandle is null ? null : ToBase64Url(UserHandle)
            },
            clientExtensionResults = new { }
        });
    }

    private byte[] ClientData(string type, string challenge) =>
        Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { type, challenge, origin = Origin, crossOrigin = false }));

    private byte[] AuthenticatorData(string rpId, byte flags, byte[]? attestedCredential)
    {
        var counter = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(counter, ++_counter);
        return [.. SHA256.HashData(Encoding.UTF8.GetBytes(rpId)), flags, .. counter, .. attestedCredential ?? []];
    }

    private byte[] AttestedCredentialData()
    {
        var parameters = _key.ExportParameters(includePrivateParameters: false);
        var cose = new CborWriter(CborConformanceMode.Ctap2Canonical);
        cose.WriteStartMap(5);
        cose.WriteInt32(1); cose.WriteInt32(2);     // kty: EC2
        cose.WriteInt32(3); cose.WriteInt32(-7);    // alg: ES256
        cose.WriteInt32(-1); cose.WriteInt32(1);    // crv: P-256
        cose.WriteInt32(-2); cose.WriteByteString(parameters.Q.X!);
        cose.WriteInt32(-3); cose.WriteByteString(parameters.Q.Y!);
        cose.WriteEndMap();

        var length = new byte[2];
        BinaryPrimitives.WriteUInt16BigEndian(length, (ushort)CredentialId.Length);
        return [.. new byte[16], .. length, .. CredentialId, .. cose.Encode()];
    }

    public static string ToBase64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static byte[] FromBase64Url(string value)
    {
        var padded = value.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(padded.PadRight(padded.Length + (4 - padded.Length % 4) % 4, '='));
    }

    public void Dispose() => _key.Dispose();
}
