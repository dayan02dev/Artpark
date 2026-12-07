import { api } from './apiClient';

/**
 * Dev/demo helper: read the latest OTP code for an email from the server's DEV-ONLY endpoint
 * (GET /ops/dev/latest-otp?email= — 404 in production). `/ops/outbox` deliberately redacts OTP
 * bodies, so the code is fetched from this dedicated dev seam instead. Used purely to surface the
 * code on the SignIn screen in dev; production returns 404 and this yields null.
 */
export async function fetchLatestOtpCode(email: string): Promise<string | null> {
  const res = await api.GET('/ops/dev/latest-otp', {
    params: { query: { email: email.trim().toLowerCase() } },
  });
  if (!res.ok) return null;
  const code: string | undefined = res.data.code;
  return code ?? null;
}
