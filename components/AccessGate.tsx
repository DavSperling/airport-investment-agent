"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const KEY = "access-code";
const AccessContext = createContext<{ code: string; reset: () => void }>({ code: "", reset: () => {} });
export const useAccess = () => useContext(AccessContext);

/** Asks for the access code, or takes it once from ?code= and removes it from the address bar. */
export function AccessGate({ children }: { children: ReactNode }) {
  const [code, setCode] = useState<string | null>(null); // null until the browser storage has been read
  const [draft, setDraft] = useState("");
  const [rejected, setRejected] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get("code");
    if (fromUrl) {
      sessionStorage.setItem(KEY, fromUrl);
      url.searchParams.delete("code");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage once after mount
    setCode(fromUrl ?? sessionStorage.getItem(KEY) ?? "");
  }, []);

  if (code === null) return null;
  if (code) {
    const reset = () => { sessionStorage.removeItem(KEY); setRejected(true); setCode(""); };
    return <AccessContext.Provider value={{ code, reset }}>{children}</AccessContext.Provider>;
  }
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <form
        className="w-full max-w-sm space-y-4"
        onSubmit={(e) => { e.preventDefault(); const c = draft.trim(); if (c) { sessionStorage.setItem(KEY, c); setRejected(false); setCode(c); } }}
      >
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Airport Investment Intelligence</h1>
          <p className="text-sm text-muted-foreground">Enter the access code you were given to open the assistant.</p>
        </div>
        <div className="space-y-2">
          <label htmlFor="code" className="text-sm font-medium">Access code</label>
          <Input id="code" type="password" autoFocus autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} aria-invalid={rejected} aria-describedby={rejected ? "code-error" : undefined} />
          {rejected && <p id="code-error" role="alert" className="text-sm text-destructive">That code was not accepted. Check it and try again.</p>}
        </div>
        <Button type="submit" className="w-full" disabled={!draft.trim()}>Open the assistant</Button>
      </form>
    </main>
  );
}
