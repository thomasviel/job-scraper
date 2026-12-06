import { NextResponse } from "next/server";
import { createSupabaseStaticClient } from "@/utils/supabase/server";
import { isAdminRequest } from "@/lib/fr/adminSession";
import { RESTORED } from "@/lib/fr/hiddenJobs";

export const dynamic = "force-dynamic";

/** Fork addition: puts a job hidden by the filters back in the person's list (admin only). */
export async function POST(request: Request) {
  if (!(await isAdminRequest())) return NextResponse.json({ error: "Réservé à l'admin." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const jobId = typeof body?.job_id === "string" ? body.job_id : "";
  if (!jobId) return NextResponse.json({ error: "job_id manquant." }, { status: 400 });

  const { data, error } = await createSupabaseStaticClient()
    .from("jobs")
    .update({ is_interested: null, fr_hidden_reason: RESTORED, fr_hidden_suspect: false })
    .eq("job_id", jobId)
    .eq("is_interested", false)
    .not("fr_hidden_reason", "is", null)
    .select("job_id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "Offre introuvable ou pas masquée par un filtre." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
