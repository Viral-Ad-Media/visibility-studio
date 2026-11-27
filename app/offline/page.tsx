import type { Metadata } from "next";
import OfflineCockpit from "@/components/OfflineCockpit";

export const metadata: Metadata = {
  title: "Offline Cockpit",
};

export default function OfflinePage() {
  return <OfflineCockpit />;
}
