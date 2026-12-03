import { AccessGate } from "@/components/AccessGate";
import { Chat } from "@/components/Chat";
import { meta } from "@/lib/data/store";

export default function Home() {
  return (
    <AccessGate>
      <main className="flex flex-1 flex-col"><Chat scope={`${meta.airports} US commercial airports · traffic and routes ${meta.traffic_window} · delays ${meta.delays_window}`} /></main>
    </AccessGate>
  );
}
