import { AccessGate } from "@/components/AccessGate";
import { Chat } from "@/components/Chat";
import { meta } from "@/lib/data/store";

export default function Home() {
  return (
    <AccessGate>
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3">
          <h1 className="font-semibold tracking-tight">Airport Investment Intelligence</h1>
          <p className="text-xs text-muted-foreground">
            {meta.airports} US commercial airports · traffic and routes {meta.traffic_window} · delays {meta.delays_window}
          </p>
        </div>
      </header>
      <main className="flex flex-1 flex-col"><Chat /></main>
    </AccessGate>
  );
}
