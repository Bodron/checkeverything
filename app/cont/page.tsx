import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Search, UserRound } from "lucide-react";
import { auth } from "@/lib/auth";
import { AccountBundles } from "@/components/account-bundles";
import { AccountControls } from "@/components/account-controls";
import { AccountFavorites } from "@/components/account-favorites";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Contul meu | Poftă" };
export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/conectare");
  return <main className="account-page page-width">
    <header className="account-page-header"><Link href="/" className="auth-back"><ArrowLeft size={17} /> Înapoi la căutare</Link><AccountControls /></header>
    <section className="account-panel">
      <div className="account-avatar"><UserRound size={32} /></div>
      <p className="auth-eyebrow">CONTUL MEU</p>
      <h1>Bun venit, {session.user.name}!</h1>
      <p className="account-email">{session.user.email}</p>
      <p>Ești conectat la Poftă.</p>
      <Button asChild className="auth-submit"><Link href="/"><Search size={18} /> Începe o căutare</Link></Button>
    </section>
    <AccountFavorites accountId={session.user.id} />
    <AccountBundles />
  </main>;
}
