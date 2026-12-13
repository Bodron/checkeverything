"use client";

import Link from "next/link";
import { LogIn, LogOut, UserRound } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";

export function AccountControls() {
  const { data: session, isPending } = authClient.useSession();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setLeaving(true); setError("");
    try {
      const result = await authClient.signOut();
      if (result.error) setError("Deconectarea a eșuat. Încearcă din nou.");
      else router.refresh();
    } catch { setError("Conexiunea a eșuat. Încearcă din nou."); }
    finally { setLeaving(false); }
  }

  return <div className="account-controls">
    {session ? <>
      <Button asChild variant="outline" className="account-link"><Link href="/cont"><UserRound size={16} /><span>Contul meu</span></Link></Button>
      <Button variant="ghost" size="icon" aria-label="Deconectează-te" title="Deconectează-te" onClick={signOut} disabled={leaving}><LogOut size={17} /></Button>
    </> : <Button asChild variant="outline" className="account-link" aria-busy={isPending}><Link href="/conectare"><LogIn size={16} /><span>Conectează-te</span></Link></Button>}
    {error && <span role="alert" className="account-error">{error}</span>}
  </div>;
}
