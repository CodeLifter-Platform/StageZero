import { describe, expect, it } from 'vitest';
import { fromBase64Url, toBase64Url, toCreationOptions, toRequestOptions } from './webauthn';

describe('webauthn conversions', () => {
  it('round-trips bytes through base64url, without padding or url-unsafe characters', () => {
    const bytes = new Uint8Array([0, 251, 255, 62, 63, 1]);

    const encoded = toBase64Url(bytes);

    expect(encoded).not.toMatch(/[+/=]/);
    expect(new Uint8Array(fromBase64Url(encoded))).toEqual(bytes);
  });

  it('turns the server creation options into what the browser takes', () => {
    const options = toCreationOptions({
      challenge: 'AAEC', rp: { id: 'dns.example.com', name: 'StageZero' },
      user: { id: 'BwgJ', name: 'a@b.c', displayName: 'a@b.c' }, pubKeyCredParams: [],
      excludeCredentials: [{ type: 'public-key', id: 'AQID' }],
    });

    expect(new Uint8Array(options.challenge as ArrayBuffer)).toEqual(new Uint8Array([0, 1, 2]));
    expect(new Uint8Array(options.user.id as ArrayBuffer)).toEqual(new Uint8Array([7, 8, 9]));
    expect(new Uint8Array(options.excludeCredentials?.[0]?.id as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
    expect(options.rp.id).toBe('dns.example.com');
  });

  it('turns the server request options into what the browser takes', () => {
    const options = toRequestOptions({ challenge: 'AAEC', rpId: 'dns.example.com', allowCredentials: [{ type: 'public-key', id: 'AQID' }] });

    expect(new Uint8Array(options.allowCredentials?.[0]?.id as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
    expect(options.rpId).toBe('dns.example.com');
  });
});
