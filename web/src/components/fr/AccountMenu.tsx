"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { EyeOff, LogOut, ScrollText } from "lucide-react";

/** Fork addition: "Journal" (admin only) and "Se déconnecter" links of the nav bar (src/lib/fr/auth.ts). */
export function useFrRole(): "admin" | "user" | null {
  const [role, setRole] = useState<"admin" | "user" | null>(null);
  useEffect(() => {
    const value = document.cookie.match(/(?:^|;\s*)fr_role=(admin|user)/)?.[1];
    setRole((value as "admin" | "user" | undefined) ?? null);
  }, []);
  return role;
}

async function logout() {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  window.location.assign("/login");
}

export default function AccountMenu({ mobile = false, onNavigate }: { mobile?: boolean; onNavigate?: () => void }) {
  const role = useFrRole();
  if (!role) return null;
  const item = mobile
    ? "flex w-full items-center px-4 py-3 mx-2 rounded-lg text-gray-700 hover:bg-gray-50 font-medium"
    : "px-3 py-2 rounded-lg flex items-center text-sm font-medium text-gray-600 hover:text-slate-900 hover:bg-gray-50";
  const icon = mobile ? "mr-3" : "mr-2";
  return (
    <>
      {role === "admin" && (
        <Link href="/admin/connexions" className={item} onClick={onNavigate} title="Journal des connexions">
          <ScrollText size={18} className={icon} />
          <span>Journal</span>
        </Link>
      )}
      {role === "admin" && (
        <Link href="/admin/ecartees" className={item} onClick={onNavigate} title="Offres écartées par les filtres">
          <EyeOff size={18} className={icon} />
          <span>Écartées</span>
        </Link>
      )}
      <button type="button" onClick={logout} className={item} title="Se déconnecter">
        <LogOut size={18} className={icon} />
        {mobile ? <span>Se déconnecter</span> : <span className="sr-only">Se déconnecter</span>}
      </button>
    </>
  );
}
