import { redirect } from "next/navigation";

/** Old address of the hidden jobs page, now open to everyone: /ecartees. */
export default function OldHiddenJobsPage() {
  redirect("/ecartees");
}
