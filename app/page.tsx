import { AccessGate } from "@/components/AccessGate";
import { Chat } from "@/components/Chat";
import { meta } from "@/lib/data/store";

export default function Home() {
  return (
    <AccessGate>
      <main className="flex flex-1 flex-col"><Chat scope={`${meta.airports} US commercial airports · BTS data ${meta.traffic_window}`} /></main>
    </AccessGate>
  );
}
