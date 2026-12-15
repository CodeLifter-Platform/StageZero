// The one way the web app talks to the API. Same-origin, cookie session, JSON, and the
// X-Requested-With header the server demands on every state-changing call
// (StageZero/Api/ApiPipeline.cs). Failures become an ApiError whose message is the server's
// problem title: the server only ever puts text written for the operator there.
import type {
  AccessStatus, AccountResult, AppCredential, BucketDomains, CreateCredentialInput, CreatedCredential, DownloadLink, ObjectListing, R2Object, CloudflareCredential, CloudflareDnsRecord, CloudflareZone, CreateBucketInput, CreatedPostgres,
  AuthenticatorSetup, CreatePostgresInput, CurrentIp, LoginResponse, Passkey, RecoveryCodes, SecurityView, DatabaseStatus, DatabaseSwitchResult, DeleteRouteResult, DnsProvider, DnsRecord,
  DnsRecordInput, EmailUpdateResult, EmailUpdates, IdentityProvider, ImportResult, IpGroup, PostgresDiscovery,
  CustomDomainInput, PostgresTarget, PostgresTestResult, R2Bucket, R2CustomDomain, R2ManagedDomain, RouteAccess, RoutesResult,
  SaveRouteResult, ServiceTokenInfo, SessionInfo, SessionUser, SetupResult, SetupView, StorageOptions, TunnelConfig, TunnelRoute,
  TunnelRouteInput
} from './types';

export class ApiError extends Error {
  readonly status: number;
  /** The server's trace reference for a 500, to find the failure in its log. */
  readonly reference: string | undefined;
  /** Sign-in's second step: the challenge is gone (expired, used, voided), so start again from the password. */
  readonly signInExpired: boolean;

  constructor(status: number, message: string, reference?: string, signInExpired = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.reference = reference;
    this.signInExpired = signInExpired;
  }

  /** The session is gone (signed out elsewhere, password changed, locked). */
  get isSignedOut(): boolean { return this.status === 401; }

  /** Signed in, but the account setup (verify email, replace password) isn't done. */
  get isAccountSetupRequired(): boolean { return this.status === 403; }
}

type Listener = (error: ApiError) => void;
const sessionListeners = new Set<Listener>();

/** Notified when any call finds the session gone or blocked, so the shell can send the user to sign in. */
export function onSessionLost(listener: Listener): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

async function toError(response: Response): Promise<ApiError> {
  let title: string | undefined;
  let reference: string | undefined;
  let signInExpired = false;
  try {
    const body = await response.json() as { title?: string; traceId?: string; signInExpired?: boolean };
    title = body.title;
    reference = body.traceId;
    signInExpired = body.signInExpired === true;
  } catch {
    // Not a problem document (a proxy page, a dropped connection).
  }

  if (response.status >= 500 && response.status !== 502) {
    const message = 'StageZero hit an unexpected error. Your DNS records and tunnel routes are unaffected; '
      + 'try again, and if it keeps happening, the server log has the details.';
    return new ApiError(response.status, message, reference);
  }
  return new ApiError(response.status, title ?? `Request failed (${response.status}).`, reference, signInExpired);
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-Requested-With'] = 'StageZero';
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach StageZero. Check that the server is running.");
  }

  if (!response.ok) {
    const error = await toError(response);
    // Signing in is expected to 401 on a wrong password; that isn't a lost session.
    if ((error.isSignedOut || error.isAccountSetupRequired) && !path.startsWith('/api/auth/')) {
      sessionListeners.forEach((l) => l(error));
    }
    throw error;
  }

  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

/** An object key as URL path segments: each segment escaped, the slashes kept as separators. */
function objectPath(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

/**
 * A raw PUT of a file, streamed as the request body. XMLHttpRequest rather than fetch for the
 * one thing fetch cannot do: report upload progress. Same headers and error shape as request().
 */
export function upload<T>(path: string, body: Blob, contentType: string, onProgress?: (fraction: number) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', path);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('X-Requested-With', 'StageZero');
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    xhr.onerror = () => reject(new ApiError(0, "Can't reach StageZero. Check that the server is running."));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.responseText ? JSON.parse(xhr.responseText) as T : undefined as T);
        return;
      }
      let title: string | undefined;
      let reference: string | undefined;
      try {
        const problem = JSON.parse(xhr.responseText) as { title?: string; traceId?: string };
        title = problem.title;
        reference = problem.traceId;
      } catch {
        // Not a problem document.
      }
      const error = xhr.status >= 500 && xhr.status !== 502
        ? new ApiError(xhr.status, 'StageZero hit an unexpected error. The upload did not complete; try again, and if it keeps happening, the server log has the details.', reference)
        : new ApiError(xhr.status, title ?? `Upload failed (${xhr.status}).`, reference);
      if (error.isSignedOut || error.isAccountSetupRequired) sessionListeners.forEach((l) => l(error));
      reject(error);
    };
    xhr.send(body);
  });
}

const get = <T>(path: string) => request<T>('GET', path);
const post = <T>(path: string, body: unknown = {}) => request<T>('POST', path, body);
const put = <T>(path: string, body: unknown) => request<T>('PUT', path, body);
const del = <T>(path: string) => request<T>('DELETE', path);

export const api = {
  auth: {
    session: () => get<SessionInfo>('/api/auth/session'),
    setup: (email: string, password: string, registerWithCodeLifter: boolean) =>
      post<SetupResult>('/api/auth/setup', { email, password, registerWithCodeLifter }),
    login: (email: string, password: string) => post<LoginResponse>('/api/auth/login', { email, password }),
    /** The second step: an authenticator code, or a recovery code in its place. */
    loginTwoFactor: (twoFactorToken: string, answer: { code: string } | { recoveryCode: string }) =>
      post<SessionUser>('/api/auth/login/two-factor', { twoFactorToken, ...answer }),
    /** WebAuthn request options for this challenge's account, as JSON. */
    passkeyOptions: (twoFactorToken: string) => post<unknown>('/api/auth/login/passkey/options', { twoFactorToken }),
    loginPasskey: (twoFactorToken: string, credential: string) =>
      post<SessionUser>('/api/auth/login/passkey', { twoFactorToken, credential }),
    logout: () => post<undefined>('/api/auth/logout'),
    forgotPassword: (email: string) => post<undefined>('/api/auth/forgot-password', { email }),
    resetPassword: (email: string, code: string, newPassword: string) =>
      post<undefined>('/api/auth/reset-password', { email, code, newPassword }),
    sendVerification: (email: string) => post<undefined>('/api/auth/account/send-verification', { email }),
    verifyEmail: (code: string) => post<SessionUser>('/api/auth/account/verify-email', { code }),
    changePassword: (currentPassword: string, newPassword: string) =>
      post<SessionUser>('/api/auth/account/change-password', { currentPassword, newPassword }),
  },
  ip: {
    current: () => get<CurrentIp>('/api/ip/current'),
    history: () => get<IpGroup[]>('/api/ip/history'),
    check: () => post<CurrentIp>('/api/ip/check'),
  },
  dns: {
    providers: () => get<DnsProvider[]>('/api/dns/providers'),
    addProvider: (name: string, zoneId: string, isActive: boolean) =>
      post<DnsProvider>('/api/dns/providers', { name, zoneId, isActive }),
    toggleProvider: (id: number) => post<DnsProvider>(`/api/dns/providers/${id}/toggle`),
    deleteProvider: (id: number) => del<undefined>(`/api/dns/providers/${id}`),
    addRecord: (providerId: number, input: DnsRecordInput) => post<DnsRecord>(`/api/dns/providers/${providerId}/records`, input),
    updateRecord: (id: number, input: DnsRecordInput) => put<DnsRecord>(`/api/dns/records/${id}`, input),
    deleteRecord: (id: number) => del<undefined>(`/api/dns/records/${id}`),
    zones: () => get<CloudflareZone[]>('/api/dns/zones'),
    cloudflareRecords: (providerId: number) => get<CloudflareDnsRecord[]>(`/api/dns/providers/${providerId}/cloudflare-records`),
    importAll: (providerId: number) => post<ImportResult>(`/api/dns/providers/${providerId}/import`),
  },
  tunnel: {
    config: () => get<{ config: TunnelConfig | null }>('/api/tunnel/config'),
    loadAccount: () => get<AccountResult>('/api/tunnel/account'),
    create: (zoneId: string, tunnelName: string) => post<SetupView>('/api/tunnel/create', { zoneId, tunnelName }),
    adopt: (zoneId: string, tunnelId: string) => post<SetupView>('/api/tunnel/adopt', { zoneId, tunnelId }),
    connectorToken: () => post<{ connectorToken: string }>('/api/tunnel/connector-token'),
    clear: () => del<undefined>('/api/tunnel/config'),
    routes: () => get<RoutesResult>('/api/tunnel/routes'),
    route: (id: number) => get<TunnelRoute>(`/api/tunnel/routes/${id}`),
    defaults: () => get<RouteAccess>('/api/tunnel/routes/defaults'),
    createRoute: (input: TunnelRouteInput) => post<SaveRouteResult>('/api/tunnel/routes', input),
    updateRoute: (id: number, input: TunnelRouteInput) => put<SaveRouteResult>(`/api/tunnel/routes/${id}`, input),
    toggleRoute: (id: number) => post<SaveRouteResult>(`/api/tunnel/routes/${id}/toggle`),
    deleteRoute: (id: number) => del<DeleteRouteResult>(`/api/tunnel/routes/${id}`),
    accessStatus: (id: number) => get<AccessStatus>(`/api/tunnel/routes/${id}/access-status`),
    identityProviders: () => get<IdentityProvider[]>('/api/tunnel/access/identity-providers'),
    serviceTokens: () => get<ServiceTokenInfo[]>('/api/tunnel/access/service-tokens'),
  },
  settings: {
    // The one Cloudflare token every feature uses. It goes in on save and never comes back.
    cloudflare: () => get<CloudflareCredential>('/api/settings/cloudflare'),
    saveCloudflare: (apiToken: string, accountId: string) =>
      put<CloudflareCredential>('/api/settings/cloudflare', { apiToken, accountId: accountId || null }),
    checkCloudflare: () => post<CloudflareCredential>('/api/settings/cloudflare/check'),
    removeCloudflare: () => del<undefined>('/api/settings/cloudflare'),
    emailUpdates: () => get<EmailUpdates>('/api/settings/email-updates'),
    subscribe: (key: string) => post<EmailUpdateResult>('/api/settings/email-updates', { key }),
    /** Asks codelifter.net to email the signed-in address a one-hour link to manage its lists. */
    manageLink: () => post<EmailUpdateResult>('/api/settings/email-updates/manage-link', {}),
  },
  /** Two-factor sign-in for the signed-in operator: the authenticator app, recovery codes and passkeys. */
  security: {
    status: () => get<SecurityView>('/api/settings/security'),
    authenticator: () => post<AuthenticatorSetup>('/api/settings/security/authenticator'),
    enable: (code: string) => post<RecoveryCodes>('/api/settings/security/two-factor/enable', { code }),
    disable: () => post<undefined>('/api/settings/security/two-factor/disable'),
    resetAuthenticator: () => post<undefined>('/api/settings/security/two-factor/reset-authenticator'),
    newRecoveryCodes: () => post<RecoveryCodes>('/api/settings/security/recovery-codes'),
    passkeyOptions: () => post<unknown>('/api/settings/security/passkeys/options'),
    addPasskey: (credential: string, name?: string) => post<Passkey>('/api/settings/security/passkeys', { credential, name }),
    renamePasskey: (id: string, name: string) => put<Passkey>(`/api/settings/security/passkeys/${encodeURIComponent(id)}`, { name }),
    deletePasskey: (id: string) => del<undefined>(`/api/settings/security/passkeys/${encodeURIComponent(id)}`),
  },
  /** R2 buckets and the hostnames in front of them. Objects are not here yet. */
  storage: {
    options: () => get<StorageOptions>('/api/storage/options'),
    buckets: () => get<{ buckets: R2Bucket[] }>('/api/storage/buckets'),
    createBucket: (input: CreateBucketInput) => post<R2Bucket>('/api/storage/buckets', input),
    deleteBucket: (bucket: string) => del<undefined>(`/api/storage/buckets/${encodeURIComponent(bucket)}`),
    domains: (bucket: string) => get<BucketDomains>(`/api/storage/buckets/${encodeURIComponent(bucket)}/domains`),
    setPublicAccess: (bucket: string, enabled: boolean) =>
      put<R2ManagedDomain>(`/api/storage/buckets/${encodeURIComponent(bucket)}/domains/managed`, { enabled }),
    addDomain: (bucket: string, input: CustomDomainInput) =>
      post<R2CustomDomain>(`/api/storage/buckets/${encodeURIComponent(bucket)}/domains/custom`, input),
    updateDomain: (bucket: string, domain: string, enabled: boolean, minTls: string | null) =>
      put<R2CustomDomain>(`/api/storage/buckets/${encodeURIComponent(bucket)}/domains/custom/${encodeURIComponent(domain)}`, { enabled, minTls }),
    removeDomain: (bucket: string, domain: string) =>
      del<undefined>(`/api/storage/buckets/${encodeURIComponent(bucket)}/domains/custom/${encodeURIComponent(domain)}`),
    objects: (bucket: string, prefix: string, cursor?: string | null) =>
      get<ObjectListing>(`/api/storage/buckets/${encodeURIComponent(bucket)}/objects?prefix=${encodeURIComponent(prefix)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
    /** Streams the file as the request body; progress is 0..1 of the bytes sent. */
    uploadObject: (bucket: string, key: string, file: Blob, onProgress?: (fraction: number) => void) =>
      upload<R2Object>(`/api/storage/buckets/${encodeURIComponent(bucket)}/objects/${objectPath(key)}`, file, file.type || 'application/octet-stream', onProgress),
    createFolder: (bucket: string, prefix: string) => post<R2Object>(`/api/storage/buckets/${encodeURIComponent(bucket)}/folders`, { prefix }),
    deleteObjects: (bucket: string, keys: string[], folders: string[]) =>
      post<{ deleted: number }>(`/api/storage/buckets/${encodeURIComponent(bucket)}/objects/delete`, { keys, folders }),
    downloadUrl: (bucket: string, key: string) => get<DownloadLink>(`/api/storage/buckets/${encodeURIComponent(bucket)}/download?key=${encodeURIComponent(key)}`),
    credentials: () => get<{ credentials: AppCredential[] }>('/api/storage/credentials'),
    createCredential: (input: CreateCredentialInput) => post<CreatedCredential>('/api/storage/credentials', input),
    rollCredential: (id: string) => post<CreatedCredential>(`/api/storage/credentials/${encodeURIComponent(id)}/roll`),
    deleteCredential: (id: string) => del<undefined>(`/api/storage/credentials/${encodeURIComponent(id)}`),
  },
  database: databaseApi('/api/settings/database'),
  /** The same calls on the first-run page, open only while no user exists. */
  setupDatabase: databaseApi('/api/setup/database'),
  /** Finding a PostgreSQL on the machine, or creating StageZero's own container. Settings only, never first run. */
  databaseProvisioning: {
    discover: () => get<PostgresDiscovery>('/api/settings/database/postgres/discover'),
    // Both passwords go in once and are never returned.
    create: (input: CreatePostgresInput) => post<CreatedPostgres>('/api/settings/database/postgres/create', input),
  },
};

export type ProvisioningApi = typeof api.databaseProvisioning;

export type DatabaseApi = ReturnType<typeof databaseApi>;

function databaseApi(base: string) {
  return {
    status: () => get<DatabaseStatus>(base),
    test: (target: PostgresTarget) => post<PostgresTestResult>(`${base}/test`, target),
    switchTo: (target: PostgresTarget) => post<DatabaseSwitchResult>(`${base}/switch`, target),
  };
}

/** Live IP changes over server-sent events. Returns a function that closes the stream. */
export function subscribeToIp(onIp: (ip: CurrentIp) => void): () => void {
  if (typeof EventSource === 'undefined') return () => {};
  const source = new EventSource('/api/ip/events');
  const handle = (event: MessageEvent<string>) => {
    try { onIp(JSON.parse(event.data) as CurrentIp); } catch { /* ignore a malformed event */ }
  };
  source.addEventListener('ip-current', handle as EventListener);
  source.addEventListener('ip-changed', handle as EventListener);
  return () => source.close();
}
