import { UserProfile } from "@clerk/nextjs";

export default function SecurityPage() {
  return (
    <div className="w-full">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-100">Security</h1>
        <p className="text-sm text-slate-500 mt-1">
          Manage your password, active sessions, and multi-factor authentication.
        </p>
      </div>
      <UserProfile
        routing="hash"
        appearance={{
          elements: {
            rootBox: "w-full",
            cardBox: "w-full max-w-none shadow-none",
          },
        }}
      />
    </div>
  );
}
