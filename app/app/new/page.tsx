import { redirect } from "next/navigation";

export default function NewAuditRedirectPage() {
  redirect("/app/audits?new=1");
}
