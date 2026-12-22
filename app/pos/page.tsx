"use client";

import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Eye, EyeOff, LockKeyhole, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PosWorkspace } from "../admin/page";
import { setCounterSession, siteApiUrl, usesExternalSiteApi } from "../../lib/site-api-client";
import styles from "./pos-portal.module.css";

const readOnlyPreview = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_FANZZY_DATA_MODE === "live-read-only";
const connectivityProbeUrl = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" ? "/api/admin-auth" : process.env.NEXT_PUBLIC_NETWORK_STATUS_URL || "https://www.gstatic.com/generate_204";

export default function PosPage() {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const [counterOpen, setCounterOpen] = useState(false);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [message, setMessage] = useState("");
  const messageTimerRef = useRef<number | null>(null);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => () => setCounterSession(""), []);

  useEffect(() => {
    if (!readOnlyPreview) return;
    let active = true;
    void fetch("/api/admin-auth", { cache: "no-store" }).then(response => response.json())
      .then(session => { if (active && session.authenticated) setCounterOpen(true); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let isMounted = true;
    let activeProbe: AbortController | null = null;

    const checkConnectivity = async () => {
      activeProbe?.abort();
      if (!navigator.onLine) {
        setIsOnline(false);
        return;
      }

      const probe = new AbortController();
      activeProbe = probe;
      const timeout = window.setTimeout(() => probe.abort(), 3_500);
      try {
        await fetch(connectivityProbeUrl, {
          cache: "no-store",
          mode: "no-cors",
          signal: probe.signal,
        });
        if (isMounted && activeProbe === probe) setIsOnline(true);
      } catch {
        if (isMounted && activeProbe === probe) setIsOnline(false);
      } finally {
        window.clearTimeout(timeout);
      }
    };

    const markOffline = () => {
      activeProbe?.abort();
      setIsOnline(false);
    };
    const markOnline = () => { void checkConnectivity(); };

    void checkConnectivity();
    const interval = window.setInterval(() => { void checkConnectivity(); }, 10_000);
    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);
    return () => {
      isMounted = false;
      activeProbe?.abort();
      window.clearInterval(interval);
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
    };
  }, []);

  const clearMessage = () => {
    if (messageTimerRef.current !== null) {
      window.clearTimeout(messageTimerRef.current);
      messageTimerRef.current = null;
    }
    setMessage("");
  };
  const notify = (nextMessage: string, durationMs = 2_200) => {
    if (messageTimerRef.current !== null) window.clearTimeout(messageTimerRef.current);
    setMessage(nextMessage);
    messageTimerRef.current = window.setTimeout(() => {
      setMessage("");
      messageTimerRef.current = null;
    }, durationMs);
  };
  useEffect(() => () => {
    if (messageTimerRef.current !== null) window.clearTimeout(messageTimerRef.current);
  }, []);

  const openCounter = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password) {
      setPasswordError("Enter the POS password to open this counter.");
      return;
    }
    setIsUnlocking(true);
    setPasswordError("");
    try {
      const response = await fetch(usesExternalSiteApi ? siteApiUrl("/pos-auth") : `${basePath}/api/pos-auth`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; authenticated?: boolean; token?: string };
      if (!response.ok || result.authenticated !== true || (usesExternalSiteApi && !result.token)) {
        setPasswordError(result.error || "The password could not be verified.");
        return;
      }
      setCounterSession(usesExternalSiteApi ? result.token! : "");
    } catch {
      setPasswordError("Could not reach POS sign-in. Please try again.");
      return;
    } finally {
      setIsUnlocking(false);
    }
    setPassword("");
    setCounterOpen(true);
    setSessionVersion((current) => current + 1);
  };

  const endSession = () => {
    setCounterSession("");
    setCounterOpen(false);
    clearMessage();
    setPassword("");
    setPasswordError("");
  };

  if (counterOpen) {
    return (
      <main className={styles.counterPage}>
        <header className={styles.counterHeader}>
          <div className={styles.counterIdentity}>
            <img src={`${basePath}/fanzzy-mark.png`} alt="Fanzzy" />
            <div><span>FANZZY RETAIL</span><strong>Point of sale</strong></div>
          </div>
          <div className={styles.counterActions}>

            <span className={styles.counterCashier}><small>SESSION</small><strong>Fanzzy POS</strong></span>
            <span className={`${styles.counterOnline}${isOnline ? "" : ` ${styles.counterOffline}`}`} role="status" aria-live="polite"><i /> {isOnline ? "Online" : "Offline"}</span>
            <Link href={`${basePath}/admin`} className={styles.counterAdmin}>Admin</Link>
            <button type="button" onClick={endSession}>Exit POS</button>
          </div>
        </header>
        {message && <p className={styles.toast} role="status">{message}</p>}
        <div className={styles.counterWorkspace}>
          <PosWorkspace request={sessionVersion} onNotify={notify} />
        </div>
      </main>
    );
  }

  return (
    <main className={styles.portalPage}>
      <span className={styles.backdropOrbit} aria-hidden="true" />
      <span className={styles.backdropGrid} aria-hidden="true" />
      <header className={styles.portalHeader}>
        <Link href={`${basePath}/admin`} className={styles.backLink}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to admin
        </Link>
        <div className={styles.wordmark}>
          <img src={`${basePath}/fanzzy-mark.png`} alt="Fanzzy" />
          <span>FANZZY <i>COUNTER</i></span>
        </div>
        <span className={styles.headerStatus}><span /> Counter online</span>
      </header>

      <section className={styles.launchDeck} aria-labelledby="pos-access-title">
        <aside className={styles.signalPanel}>
          <div className={styles.signalTopline}>
            <span><i /> Online</span>
          </div>
          <div className={styles.panelLogoFrame}>
            <img className={styles.panelLogo} src={`${basePath}/fanzzy-mark.png`} alt="Fanzzy" />
          </div>

          <div className={styles.signalCopy}>
            <p>POINT OF SALE</p>
            <h1>Begin a<br /><em>sale.</em></h1>
          </div>

          <p className={styles.minimalLocation}>Fanzzy Studio <span>·</span> Walk-in desk</p>
        </aside>

        <section className={styles.accessConsole}>
          <div className={styles.consoleHeading}>
            <span className={styles.consoleIcon}>
              <img src={`${basePath}/fanzzy-mark.png`} alt="" />
            </span>
            <div>
              <p>POINT OF SALE</p>
              <h2 id="pos-access-title">Begin a <em>sale.</em></h2>
              <span>Enter your counter key to open the walk-in desk.</span>
            </div>
          </div>

          <form className={styles.passwordForm} onSubmit={openCounter}>
            <label className={styles.passwordLabel}>
              <span>Counter key</span>
              <div className={styles.passwordInput}>
                <LockKeyhole size={17} aria-hidden="true" />
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => { setPassword(event.target.value); setPasswordError(""); }}
                  placeholder="Your secure counter key"
                  autoComplete="current-password"
                  autoFocus
                  required
                />
                <button type="button" className={styles.passwordToggle} onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? "Hide password" : "Show password"}>
                  {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
            </label>
            <p className={styles.passwordHint}><ShieldCheck size={14} aria-hidden="true" /> Checked securely on this device.</p>
            {passwordError && <p className={styles.passwordError} role="alert">{passwordError}</p>}
            <div className={styles.sessionActions}>
              <button type="submit" className={styles.primaryButton} disabled={isUnlocking}>{isUnlocking ? "Verifying key…" : "Open sales desk"} <ArrowUpRight size={17} aria-hidden="true" /></button>
            </div>
          </form>
          <p className={styles.note}><LockKeyhole size={15} aria-hidden="true" /> The desk locks automatically when you exit.</p>
        </section>
      </section>
    </main>
  );
}
