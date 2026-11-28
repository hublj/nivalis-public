/**
 * Wallet balance read from a provider's own balance API.
 *
 * Only providers with a documented balance endpoint are read automatically;
 * everything else keeps whatever the user entered by hand. `ok: false` carries
 * a message that is safe to show and never contains the key.
 */
export type WalletBalanceSnapshot =
  | {
      ok: true;
      /** Provider row the balance belongs to, when one matched. */
      providerId?: string;
      /** ISO 4217 code as the provider reports it. */
      currency: string;
      /** Total balance as a string, exactly as reported. */
      total: string;
      /** Whether the provider considers the account usable. */
      isAvailable: boolean;
      /** Unix milliseconds when the desktop fetched it. */
      fetchedAt: number;
    }
  | {
      ok: false;
      /** `no_key`: nothing configured; `auth`: key rejected; `network`: request failed. */
      reason: "no_key" | "auth" | "network" | "unsupported";
      message: string;
    };
