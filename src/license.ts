/**
 * Premium licence check.
 *
 * Premium checkout is not open yet ("coming soon"), so every premium skill is locked.
 * When a provider is chosen, implement `verifyKey` (e.g. Lemon Squeezy
 * POST https://api.lemonsqueezy.com/v1/licenses/validate, or Gumroad
 * POST https://api.gumroad.com/v2/licenses/verify), cache the result, and
 * flip PREMIUM_CHECKOUT_OPEN.
 *
 * Where the key comes from:
 * - local server: ORIONEDITS_LICENSE_KEY
 * - hosted server: the key typed on the OAuth sign-in page (it travels inside the access token),
 *   or an `x-orionedits-license` request header
 */
export const PREMIUM_CHECKOUT_OPEN = false;

export interface LicenseStatus {
  premium: boolean;
  status: 'coming-soon' | 'active' | 'missing' | 'invalid';
  message: string;
}

export async function licenseStatus(price: string, waitlistUrl: string, key: string | undefined): Promise<LicenseStatus> {
  if (!PREMIUM_CHECKOUT_OPEN) {
    return {
      premium: false,
      status: 'coming-soon',
      message: `Premium (${price} lifetime) opens soon. Join the waitlist for first access: ${waitlistUrl}`,
    };
  }
  if (!key) return { premium: false, status: 'missing', message: 'No licence key was sent.' };
  const ok = await verifyKey(key);
  return ok
    ? { premium: true, status: 'active', message: 'Premium is active.' }
    : { premium: false, status: 'invalid', message: 'That licence key was not accepted.' };
}

async function verifyKey(_key: string): Promise<boolean> {
  return false;
}
