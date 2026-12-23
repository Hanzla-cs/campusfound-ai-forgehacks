"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { liveClient, RecoveryError, type RecoveryClient } from "./client";
import { demoClient } from "./demo";

const Ctx = createContext<RecoveryClient | null>(null);

export function RecoveryProvider({ demo, institutionId, children }: { demo: boolean; institutionId: string; children: ReactNode }) {
  const client = useMemo(() => (demo ? demoClient() : liveClient(institutionId)), [demo, institutionId]);
  return <Ctx.Provider value={client}>{children}</Ctx.Provider>;
}

export function useRecovery(): RecoveryClient {
  const client = useContext(Ctx);
  if (!client) throw new Error("useRecovery needs a RecoveryProvider");
  return client;
}

export interface Loaded<T> { data?: T; error?: RecoveryError; loading: boolean; reload: () => void }

const asError = (e: unknown) => e instanceof RecoveryError ? e : new RecoveryError("INTERNAL", "Something went wrong. Try again.");

/** Loads data, and loads it again whenever the client says it may have changed. Pass a stable `load`. */
export function useLoad<T>(load: (client: RecoveryClient) => Promise<T>): Loaded<T> {
  const client = useRecovery();
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ load?: unknown; data?: T; error?: RecoveryError }>({});
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => client.subscribe(reload), [client, reload]);
  useEffect(() => { window.addEventListener("online", reload); return () => window.removeEventListener("online", reload); }, [reload]);
  useEffect(() => {
    let current = true;
    load(client).then(
      (data) => { if (current) setState({ load, data }); },
      (e: unknown) => {
        if (!current) return;
        const error = asError(e);
        // A lost connection says nothing about the data, so what is on screen stays, with any form in it. A refusal clears it.
        setState((old) => ({ load, error, data: error.code === "NETWORK" && old.load === load ? old.data : undefined }));
      },
    );
    return () => { current = false; };
  }, [client, load, tick]);
  const fresh = state.load === load;
  return { data: fresh ? state.data : undefined, error: fresh ? state.error : undefined, loading: !fresh, reload };
}

/** Runs one action at a time and keeps its error, so a double click can't submit twice. */
/** One key per form. It stays the same until the form is saved, whatever happens to the answers in between. */
export function useFormKey() {
  const key = useRef<string | null>(null);
  return { current: () => (key.current ??= crypto.randomUUID()), saved: () => { key.current = null; } };
}
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RecoveryError | null>(null);
  // `busy` only changes on the next render. This stops a second call in the same instant.
  const running = useRef(false);
  const run = useCallback(async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null);
    try { await action(); } catch (e) { setError(asError(e)); } finally { running.current = false; setBusy(false); }
  }, []);
  return { busy, error, run };
}
