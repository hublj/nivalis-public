import { IPC, type WalletBalanceSnapshot } from "@xueer/shared";
import type { HostProcess } from "../host-process";
import type { Logger } from "../logger";
import type { IpcRegistrar } from "./types";

/**
 * Balance lookups for the composer wallet.
 *
 * DeepSeek publishes `GET /user/balance`, which needs only the API key. The key
 * is read from the provider row the user already configured, or from a wallet
 * secret written through the normal `secrets.set` channel — it never travels to
 * the renderer and never reaches a log.
 */
const DEEPSEEK_HOST = "api.deepseek.com";
const WALLET_SECRET_REF = "secret:wallet:deepseek:api_key";
const BALANCE_URL = "https://api.deepseek.com/user/balance";
const REQUEST_TIMEOUT_MS = 15_000;

type ProviderRow = {
  id?: string;
  /**
   * `providers.list` returns host-core's `ProviderPublic`, which is declared
   * with `#[serde(rename_all = "camelCase")]` — so the wire field is
   * `baseUrl`, not `base_url`. Reading the snake_case name here silently
   * matched nothing and the wallet reported "no key configured" even for a
   * correctly saved DeepSeek provider.
   */
  baseUrl?: string;
  enabled?: boolean;
  /** True when an API key or OAuth credential is stored for this row. */
  hasSecret?: boolean;
};

type BalanceBody = {
  is_available?: boolean;
  balance_infos?: Array<{
    currency?: string;
    total_balance?: string;
    granted_balance?: string;
    topped_up_balance?: string;
  }>;
};

function isDeepSeek(row: ProviderRow): boolean {
  const baseUrl = (row.baseUrl ?? "").toLowerCase();
  return baseUrl.includes(DEEPSEEK_HOST);
}

/** Mirrors `secret_ref_for_provider` in host-core. */
function providerSecretRef(providerId: string): string {
  return `secret:provider:${providerId}:api_key`;
}

async function readSecret(host: HostProcess, secretRef: string): Promise<string | null> {
  try {
    const result = await host.call<{ value?: string }>("secrets.getForRuntime", { secretRef });
    const value = result?.value?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

export function registerWalletIpc({
  registrar,
  getHost,
  logger,
}: {
  registrar: IpcRegistrar;
  getHost: () => HostProcess | null;
  logger: Logger;
}): void {
  const handle = (channel: string, fn: (...args: any[]) => Promise<any>) => {
    registrar.handle(channel, async (...args) => {
      const host = getHost();
      if (!host) {
        return { ok: false, reason: "network", message: "Host is not available." } satisfies WalletBalanceSnapshot;
      }
      return fn(host, ...args);
    });
  };

  handle(IPC.invoke.walletDeepSeekBalance, async (host: HostProcess) => {
    let providerId: string | undefined;
    let key: string | null = null;

    try {
      const listed = await host.call<{ providers?: ProviderRow[] }>("providers.list", {
        includeDisabled: false,
      });
      const row = selectDeepSeekProviderRow(listed?.providers ?? []);
      if (row?.id) {
        providerId = row.id;
        key = await readSecret(host, providerSecretRef(row.id));
      }
    } catch (error) {
      logger.log("app", "provider", "warn", "provider lookup failed", {
        data: { error: error instanceof Error ? error.message : String(error) },
      });
    }

    if (!key) key = await readSecret(host, WALLET_SECRET_REF);
    if (!key) {
      return { ok: false, reason: "no_key", message: "No DeepSeek API key is configured." } satisfies WalletBalanceSnapshot;
    }

    let response: Response;
    try {
      response = await fetch(BALANCE_URL, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      logger.log("app", "provider", "warn", "balance request failed", {
        data: { error: error instanceof Error ? error.message : String(error) },
      });
      return { ok: false, reason: "network", message: "Could not reach the balance endpoint." } satisfies WalletBalanceSnapshot;
    }

    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: "auth", message: "The DeepSeek API key was rejected." } satisfies WalletBalanceSnapshot;
    }
    if (!response.ok) {
      return {
        ok: false,
        reason: "network",
        message: `Balance endpoint returned HTTP ${response.status}.`,
      } satisfies WalletBalanceSnapshot;
    }

    let body: BalanceBody;
    try {
      body = (await response.json()) as BalanceBody;
    } catch {
      return { ok: false, reason: "network", message: "Balance response was not JSON." } satisfies WalletBalanceSnapshot;
    }

    const info = body.balance_infos?.[0];
    if (!info || info.total_balance === undefined) {
      return { ok: false, reason: "network", message: "Balance response carried no amount." } satisfies WalletBalanceSnapshot;
    }

    return {
      ok: true,
      ...(providerId ? { providerId } : {}),
      currency: info.currency ?? "CNY",
      total: info.total_balance,
      isAvailable: body.is_available === true,
      fetchedAt: Date.now(),
    } satisfies WalletBalanceSnapshot;
  });
}

/**
 * The enabled DeepSeek row that holds a credential — the one the balance
 * lookup reads its key from. Exported so the wire field names stay pinned by a
 * test: `providers.list` speaks camelCase, and a snake_case read silently
 * matched nothing (the wallet then reported an unconfigured account).
 */
export function selectDeepSeekProviderRow(
  rows: readonly ProviderRow[],
): ProviderRow | undefined {
  return rows.find(
    (candidate) => candidate.enabled !== false && isDeepSeek(candidate) && candidate.hasSecret,
  );
}
