/**
 * Premium licence check.
 *
 * Premium checkout is not open yet ("coming soon"), so every premium skill is locked.
 * When a provider is chosen, implement `verifyKey` (e.g. Lemon Squeezy
 * POST https://api.lemonsqueezy.com/v1/licenses/validate, or Gumroad
 * POST https://api.gumroad.com/v2/licenses/verify), read the key from
 * ORIONEDITS_LICENSE_KEY or ~/.orionedits/license.json, cache the result, and
 * flip PREMIUM_CHECKOUT_OPEN.
 */
export const PREMIUM_CHECKOUT_OPEN = false;

export interface LicenseStatus {
  premium: boolean;
  status: 'coming-soon' | 'active' | 'missing' | 'invalid';
  message: string;
}

export async function licenseStatus(price: string, waitlistUrl: string): Promise<LicenseStatus> {
  if (!PREMIUM_CHECKOUT_OPEN) {
    return {
      premium: false,
      status: 'coming-soon',
      message: `Premium (${price} lifetime) opens soon. Join the waitlist for first access: ${waitlistUrl}`,
    };
  }
  const key = process.env.ORIONEDITS_LICENSE_KEY;
  if (!key) return { premium: false, status: 'missing', message: 'No licence key set (ORIONEDITS_LICENSE_KEY).' };
  const ok = await verifyKey(key);
  return ok
    ? { premium: true, status: 'active', message: 'Premium is active.' }
    : { premium: false, status: 'invalid', message: 'That licence key was not accepted.' };
}

export async function isPremiumUnlocked(price: string, waitlistUrl: string): Promise<boolean> {
  return (await licenseStatus(price, waitlistUrl)).premium;
}

async function verifyKey(_key: string): Promise<boolean> {
  return false;
}
