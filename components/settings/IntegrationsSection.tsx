import CalendlyCard, { type CalendlyStatus } from "@/components/CalendlyCard";
import type { CalendlyNotice } from "@/lib/calendly-connect";

export default function IntegrationsSection(props: {
  status: CalendlyStatus;
  name: string | null;
  eventTypes: { uri: string; name: string; duration: number }[];
  chosenUri: string;
  waiting: number;
  notice: CalendlyNotice | null;
}) {
  return (
    <div className="max-w-2xl">
      <CalendlyCard {...props} />
    </div>
  );
}
