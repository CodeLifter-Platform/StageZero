// The browser half of passkeys. The server sends WebAuthn options as JSON (binary fields
// base64url-encoded) and takes the browser's credential back as JSON; the browser's API
// wants and gives ArrayBuffers. These convert both ways, by hand rather than with
// PublicKeyCredential.parse*FromJSON, which not every browser StageZero is opened in has.

type Json = Record<string, unknown>;

export function toBase64Url(buffer: ArrayBuffer | ArrayBufferView): string {
  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let binary = '';
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** Passkeys need the WebAuthn API and a secure context (https, or localhost). */
export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext !== false
    && typeof window.PublicKeyCredential === 'function' && !!navigator.credentials;
}

function descriptors(list: unknown): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.map((d: Json) => ({ ...d, id: fromBase64Url(d.id as string) }) as PublicKeyCredentialDescriptor);
}

/** The server's creation options, ready for navigator.credentials.create. */
export function toCreationOptions(json: Json): PublicKeyCredentialCreationOptions {
  const user = json.user as Json;
  return {
    ...(json as unknown as PublicKeyCredentialCreationOptions),
    challenge: fromBase64Url(json.challenge as string),
    user: { ...(user as unknown as PublicKeyCredentialUserEntity), id: fromBase64Url(user.id as string) },
    excludeCredentials: descriptors(json.excludeCredentials),
  };
}

/** The server's request options, ready for navigator.credentials.get. */
export function toRequestOptions(json: Json): PublicKeyCredentialRequestOptions {
  return {
    ...(json as unknown as PublicKeyCredentialRequestOptions),
    challenge: fromBase64Url(json.challenge as string),
    allowCredentials: descriptors(json.allowCredentials),
  };
}

/** A credential from either call, as the JSON the server reads. */
export function credentialToJson(credential: PublicKeyCredential): string {
  const response = credential.response as AuthenticatorAttestationResponse & AuthenticatorAssertionResponse;
  const body: Json = {};
  if ('attestationObject' in response && response.attestationObject) {
    body.attestationObject = toBase64Url(response.attestationObject);
    body.transports = typeof response.getTransports === 'function' ? response.getTransports() : [];
  }
  if ('authenticatorData' in response && response.authenticatorData) {
    body.authenticatorData = toBase64Url(response.authenticatorData);
    body.signature = toBase64Url(response.signature);
    body.userHandle = response.userHandle ? toBase64Url(response.userHandle) : null;
  }
  body.clientDataJSON = toBase64Url(response.clientDataJSON);

  return JSON.stringify({
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    response: body,
    clientExtensionResults: credential.getClientExtensionResults?.() ?? {},
  });
}

/** Makes a passkey from the server's creation options; resolves to the credential JSON. */
export async function createPasskey(options: unknown): Promise<string> {
  const credential = await navigator.credentials.create({ publicKey: toCreationOptions(options as Json) });
  if (!credential) throw new Error('No passkey was created.');
  return credentialToJson(credential as PublicKeyCredential);
}

/** Signs the server's request options with a passkey; resolves to the assertion JSON. */
export async function signWithPasskey(options: unknown): Promise<string> {
  const credential = await navigator.credentials.get({ publicKey: toRequestOptions(options as Json) });
  if (!credential) throw new Error('No passkey was used.');
  return credentialToJson(credential as PublicKeyCredential);
}

/** What to tell the person when the browser's passkey prompt fails. */
export function passkeyErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'The passkey request was cancelled or timed out.';
    if (error.name === 'InvalidStateError') return 'This device already has a passkey for your account.';
    if (error.name === 'SecurityError') return "Passkeys don't work on this address. Open StageZero by its hostname over https.";
  }
  return (error as Error).message;
}
