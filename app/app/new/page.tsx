import NewAuditForm from "@/components/NewAuditForm";

export default function NewAuditPage() {
  return (
    <div className="w-full">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-100">
          New visibility audit
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Queue a niche and a location. The engine finds the businesses, audits
          each website, scores the opportunity, scrapes public contact emails,
          and drafts personalized outreach.
        </p>
      </div>
      <NewAuditForm />
    </div>
  );
}
