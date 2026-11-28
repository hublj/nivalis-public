import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_MODEL_PRICES,
  formatCompactTokenCount,
  type MessageUsage,
  type ModelPriceBook,
  type WalletBalanceSnapshot,
} from "@xueer/shared";
import { api } from "../../../lib/api";
import { calculateCacheRate } from "../../../lib/context-usage";
import {
  USD_TO_CNY,
  estimateCostYuan,
  formatCny,
  formatMinutes,
  resolveWalletPriceBook,
  walletRateState,
} from "../../../lib/wallet-pricing";

/**
 * One status line under the composer: this turn's spend, the session's spend,
 * the account balance read from DeepSeek's own endpoint, cache hit rate,
 * context occupancy, and the current price window. Clicking the line opens the
 * breakdown instead of crowding the toolbar.
 *
 * The balance needs a DeepSeek key. Main reads it from the provider row the
 * user already configured (or from secure storage), so nothing is typed here;
 * this component only ever sees numbers. It refreshes on a timer, so a running
 * session keeps a live figure.
 */
export function WalletBar({
  turnUsage,
  usage,
  contextWindow,
  modelId,
  sessionId,
}: {
  turnUsage?: MessageUsage | null;
  usage?: MessageUsage | null;
  contextWindow?: number;
  modelId?: string;
  sessionId?: string;
}) {
  const { t } = useTranslation();
  const [rate, setRate] = useState(() => walletRateState());
  const [priceBook, setPriceBook] = useState<ModelPriceBook>(DEFAULT_MODEL_PRICES);
  const [holidayMap, setHolidayMap] = useState<Record<string, string>>({});
  const [sessionCny, setSessionCny] = useState<number | null>(null);
  const [sessionUnpriced, setSessionUnpriced] = useState(false);
  const [balance, setBalance] = useState<WalletBalanceSnapshot | null>(null);
  const [open, setOpen] = useState(false);

  // Load price book from userDataDir (fallback to defaults on first render).
  useEffect(() => {
    void api.listModelPrices().then(setPriceBook, () => { /* keep defaults */ });
    void api.listHolidays().then((m) => setHolidayMap(m as Record<string, string>), () => { /* ignore */ });
  }, []);

  useEffect(() => {
    const holiday = holidayMap as Record<string, "holiday" | "workday"> | undefined;
    setRate(walletRateState(new Date(), holiday));
    const timer = window.setInterval(
      () => setRate(walletRateState(new Date(), holiday)),
      60_000,
    );
    return () => window.clearInterval(timer);
  }, [holidayMap]);

  const refreshBalance = useCallback(async () => {
    try {
      setBalance(await api.getWalletDeepSeekBalance());
    } catch {
      setBalance({ ok: false, reason: "network", message: "" });
    }
  }, []);

  useEffect(() => {
    void refreshBalance();
    const timer = window.setInterval(() => void refreshBalance(), 60_000);
    return () => window.clearInterval(timer);
  }, [refreshBalance]);

  useEffect(() => {
    if (open) void refreshBalance();
  }, [open, refreshBalance]);

  const turnKey = turnUsage
    ? `${turnUsage.inputTokens}:${turnUsage.outputTokens}:${turnUsage.cacheReadTokens ?? 0}:${turnUsage.cacheWriteTokens ?? 0}`
    : "";

  useEffect(() => {
    if (!sessionId) {
      setSessionCny(null);
      setSessionUnpriced(false);
      return;
    }
    let cancelled = false;
    void api
      .getSessionUsageCost(sessionId)
      .then((cost) => {
        // The host aggregates the stored per-turn costs, which are USD too, so
        // the session total needs the same conversion the turn does.
        const total =
          cost.providers.reduce((sum, provider) => sum + provider.total, 0) * USD_TO_CNY;
        const unpriced = cost.providers.reduce((sum, provider) => sum + provider.unpricedRequests, 0);
        setSessionCny(total);
        setSessionUnpriced(total === 0 && unpriced > 0);
      })
      .catch(() => {
        if (cancelled) return;
        setSessionCny(null);
        setSessionUnpriced(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, turnKey]);

  const price = resolveWalletPriceBook(modelId, priceBook);
  // The runtime reports a turn's cost in USD at the provider's list price; a
  // price-book estimate below is already CNY. Convert the reported one here so
  // both paths hand the same unit to the formatter — folding the conversion
  // into the formatter is what made the two figures disagree.
  const turnCny = useMemo(() => {
    if (!turnUsage) return undefined;
    if (turnUsage.cost && turnUsage.costStatus !== "unknown") {
      return turnUsage.cost.total * USD_TO_CNY;
    }
    if (!price) return undefined;
    return estimateCostYuan(turnUsage, rate.peak ? price.peak : price.offPeak);
  }, [price, rate.peak, turnUsage]);

  const cacheRate = turnUsage
    ? calculateCacheRate(turnUsage.inputTokens, turnUsage.cacheReadTokens)
    : undefined;
  const contextPercent =
    usage && contextWindow && contextWindow > 0
      ? Math.min(100, Math.round((usage.inputTokens / contextWindow) * 100))
      : undefined;

  const rateLabel = rate.peak ? t("chat.walletPeak") : t("chat.walletOffPeak");
  const activePrice = price ? (rate.peak ? price.peak : price.offPeak) : undefined;
  const turnText =
    turnCny === undefined
      ? turnUsage
        ? t("chat.walletUnpriced")
        : "—"
      : formatCny(turnCny);
  const sessionText =
    sessionCny === null
      ? "—"
      : sessionUnpriced
        ? t("chat.walletUnpriced")
        : formatCny(sessionCny);
  const balanceClass = (() => {
    if (balance === null || !balance.ok) return "composer-wallet-warn";
    const amount = Number.parseFloat(balance.total);
    if (!Number.isFinite(amount)) return "composer-wallet-money";
    if (balance.currency === "CNY" && amount < 1) return "composer-wallet-danger";
    if (balance.currency === "CNY" && amount < 5) return "composer-wallet-warn";
    return "composer-wallet-good";
  })();
  const cacheClass =
    cacheRate === undefined ? "" : cacheRate >= 90 ? "composer-wallet-good" : cacheRate >= 50 ? "composer-wallet-warn" : "composer-wallet-danger";
  const contextClass =
    contextPercent === undefined ? "" : contextPercent >= 80 ? "composer-wallet-danger" : contextPercent >= 60 ? "composer-wallet-warn" : "";
  const lowBalance =
    balance !== null &&
    balance.ok &&
    balance.currency === "CNY" &&
    Number.parseFloat(balance.total) < 1;
  const balanceText =
    balance === null
      ? "…"
      : balance.ok
        ? `${balance.currency === "CNY" ? "¥" : `${balance.currency} `}${balance.total}`
        : balance.reason === "no_key"
          ? t("chat.walletBalanceUnavailable")
          : t("chat.walletBalanceFailed");

  return (
    <div className={`composer-wallet-row${lowBalance ? " is-critical" : ""}`}>
      <button
        type="button"
        className="composer-wallet-bar"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={t("chat.walletOpenDetails")}
      >
        <span className="composer-wallet-bar-item">
          {t("chat.walletTurn")} <strong className="composer-wallet-money">{turnText}</strong>
        </span>
        <span className="composer-wallet-bar-item">
          {t("chat.walletSession")} <strong className="composer-wallet-money">{sessionText}</strong>
        </span>
        <span className="composer-wallet-bar-item">
          {t("chat.walletBalance")}{" "}
          <strong className={balanceClass}>{balanceText}</strong>
        </span>
        {cacheRate !== undefined ? (
          <span className="composer-wallet-bar-item">
            {t("chat.usageCacheRate")} <strong className={cacheClass}>{Math.round(cacheRate)}%</strong>
          </span>
        ) : null}
        {contextPercent !== undefined ? (
          <span className="composer-wallet-bar-item">
            {t("chat.usageContextLabel")} <strong className={contextClass}>{contextPercent}%</strong>
          </span>
        ) : null}
        <span className={`composer-wallet-bar-item ${rate.peak ? "is-peak" : "is-offpeak"}`}>
          {rateLabel}{" "}
          <span className="composer-wallet-muted">
            {t("chat.walletChangesIn", { time: formatMinutes(rate.minutesUntilChange) })}
          </span>
        </span>
      </button>

      {open ? (
        <div className="composer-wallet-popover" role="dialog" aria-label={t("chat.walletLabel")}>
          <div className="composer-wallet-popover-head">
            <strong>{t("chat.walletLabel")}</strong>
            <button type="button" className="composer-wallet-close" onClick={() => setOpen(false)}>
              ✕
            </button>
          </div>
          <dl className="composer-wallet-detail">
            <dt>{t("chat.walletTurn")}</dt>
            <dd>{turnText}</dd>
            {turnUsage ? (
              <>
                <dt>{t("chat.usageInput")}</dt>
                <dd>{formatCompactTokenCount(turnUsage.inputTokens)}</dd>
                <dt>{t("chat.usageCacheRead")}</dt>
                <dd>{formatCompactTokenCount(turnUsage.cacheReadTokens ?? 0)}</dd>
                <dt>{t("chat.usageOutput")}</dt>
                <dd>{formatCompactTokenCount(turnUsage.outputTokens)}</dd>
              </>
            ) : null}
            <dt>{t("chat.walletSession")}</dt>
            <dd>{sessionText}</dd>
            <dt>{t("chat.walletBalance")}</dt>
            <dd>{balanceText}</dd>
          </dl>
          {activePrice ? (
            <div className="composer-wallet-rates">
              <div className={`composer-wallet-rate ${rate.peak ? "is-active" : ""}`}>
                <span className="composer-wallet-rate-label">{t("chat.walletPeak")}</span>
                <span>¥{price!.peak.input.toFixed(2)}</span>
                <span>¥{price!.peak.output.toFixed(2)}</span>
              </div>
              <div className={`composer-wallet-rate ${rate.peak ? "" : "is-active"}`}>
                <span className="composer-wallet-rate-label">{t("chat.walletOffPeak")}</span>
                <span>¥{price!.offPeak.input.toFixed(2)}</span>
                <span>¥{price!.offPeak.output.toFixed(2)}</span>
              </div>
            </div>
          ) : null}
          <p className="composer-wallet-note">{t("chat.walletSource")}</p>
          <p className="composer-wallet-note">{t("chat.walletNote")}</p>
        </div>
      ) : null}
    </div>
  );
}
