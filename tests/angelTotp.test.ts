import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeTotpSecret } from '../server/config.ts';
import { AngelSmartApiClient } from '../server/providers/angelSmartApiClient.ts';

const ORIGINAL_ENV = { ...process.env };

function setDummyAngelEnv(totpSecret: string, clientCode = 'a123456') {
  process.env.ANGEL_API_KEY = '"dummy-api-key"';
  process.env.ANGEL_CLIENT_CODE = `  ${clientCode}  `;
  process.env.ANGEL_MPIN = '1234';
  process.env.ANGEL_TOTP_SECRET = totpSecret;
}

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe('Angel One TOTP secret normalization & login resilience', () => {
  it('strips quotes, spaces, hyphens, uppercases, and extracts secret from otpauth:// URIs', () => {
    expect(normalizeTotpSecret('  "jbsw-y3dp ehpk 3pxp"  ')).toBe('JBSWY3DPEHPK3PXP');
    expect(
      normalizeTotpSecret(
        'otpauth://totp/AngelOne:A123456?secret=jbsw-y3dp-ehpk-3pxp&issuer=AngelOne'
      )
    ).toBe('JBSWY3DPEHPK3PXP');
    expect(normalizeTotpSecret("'JBSWY3DPEHPK3PXP'")).toBe('JBSWY3DPEHPK3PXP');
  });

  it('rejects a 6-digit code instead of Base32 secret with a clear message and never echoes it', async () => {
    setDummyAngelEnv('482913');
    const client = new AngelSmartApiClient();
    await expect(client.login()).rejects.toThrow(/6-digit one-time code/i);
    await expect(client.login()).rejects.not.toThrow(/482913/);
  });

  it('rejects invalid Base32 characters without echoing the secret', async () => {
    setDummyAngelEnv('NOT!A@VALID#SECRET$');
    const client = new AngelSmartApiClient();
    await expect(client.login()).rejects.toThrow(/valid Base32 secret/i);
    await expect(client.login()).rejects.not.toThrow(/NOT!A@VALID/);
  });

  it('uppercases client code and retries once using Angel One Date header on >=15s clock skew', async () => {
    setDummyAngelEnv('JBSWY3DPEHPK3PXP', 'a99999');
    const skewedServerDate = new Date(Date.now() - 120_000).toUTCString();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: false,
            errorcode: 'AB1050',
            message: 'Invalid totp and client combination',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json', Date: skewedServerDate } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: true,
            data: { jwtToken: 'jwt', refreshToken: 'ref', feedToken: 'feed' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const client = new AngelSmartApiClient();
    await client.login();

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    const secondBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(firstBody.clientcode).toBe('A99999');
    expect(secondBody.clientcode).toBe('A99999');
    expect(secondBody.totp).not.toBe(firstBody.totp);
  });
});
