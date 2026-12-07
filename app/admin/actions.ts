"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { resolveOperatorAlert } from "@/lib/alerts";
import { requireUser } from "@/lib/auth";
import { isPlatformAdmin } from "@/lib/platform-admin";

/** Closes an alert on the admin page. Platform operators only. */
export async function resolveAlert(formData: FormData) {
  const user = await requireUser();
  if (!(await isPlatformAdmin(user))) redirect("/app");
  const id = Number(formData.get("id"));
  if (Number.isSafeInteger(id) && id > 0) await resolveOperatorAlert(id);
  revalidatePath("/admin");
}
