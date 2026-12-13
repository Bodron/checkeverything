"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, UserRound } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const signUp = mode === "sign-up";
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    if (signUp && password !== form.get("confirmPassword")) { setError("Parolele nu coincid."); return; }
    setBusy(true); setError("");
    try {
      const result = signUp
        ? await authClient.signUp.email({ email, password, name: String(form.get("name") ?? "").trim() || email.split("@")[0] })
        : await authClient.signIn.email({ email, password, rememberMe: form.get("rememberMe") === "on" });
      if (result.error) {
        setError(result.error.status === 429 ? "Prea multe încercări. Așteaptă un minut și încearcă din nou."
          : result.error.status >= 500 ? "Nu ne putem conecta momentan. Încearcă din nou."
          : signUp ? "Contul nu a putut fi creat. Folosește o adresă validă și o parolă de minimum 12 caractere. Dacă ai deja cont, conectează-te."
          : "Email sau parolă incorectă.");
        return;
      }
      router.replace("/cont"); router.refresh();
    } catch { setError("Conexiunea a eșuat. Încearcă din nou."); }
    finally { setBusy(false); }
  }

  return <main className="auth-page">
    <Link href="/" className="auth-back"><ArrowLeft size={17} /> Înapoi la căutare</Link>
    <div className="auth-layout">
      <section className="auth-intro">
        <Link href="/" className="wordmark">Poftă<span>.</span></Link>
        <span className="auth-eyebrow">CONTUL TĂU, ÎNTR-UN SINGUR LOC</span>
        <h1>{signUp ? <>Bine ai <em>venit.</em></> : <>Bine ai <em>revenit.</em></>}</h1>
        <p>{signUp ? "Creează-ți contul și revino oricând la Poftă." : "Conectează-te la contul tău cu adresa de email și parola."}</p>
        <div className="auth-decoration" aria-hidden="true"><LockKeyhole size={64} strokeWidth={1} /></div>
      </section>
      <section className="auth-panel" aria-labelledby="auth-title">
        <h2 id="auth-title">{signUp ? "Creează un cont" : "Conectare"}</h2>
        <p>{signUp ? "Ai deja cont?" : "Nu ai încă un cont?"} <Link href={signUp ? "/conectare" : "/inregistrare"}>{signUp ? "Conectează-te" : "Creează unul"}</Link></p>
        <form onSubmit={submit} className="auth-form">
          {signUp && <label htmlFor="auth-name">Nume <span className="auth-optional">(opțional)</span><div className="auth-field"><UserRound size={18} /><Input id="auth-name" name="name" autoComplete="name" maxLength={80} placeholder="Cum te numești?" disabled={busy} /></div></label>}
          <label htmlFor="auth-email">Email<div className="auth-field"><Mail size={18} /><Input id="auth-email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required maxLength={254} placeholder="nume@exemplu.ro" disabled={busy} /></div></label>
          <label htmlFor="auth-password">Parolă<div className="auth-field"><LockKeyhole size={18} /><Input id="auth-password" name="password" type={showPassword ? "text" : "password"} autoComplete={signUp ? "new-password" : "current-password"} required minLength={signUp ? 12 : undefined} maxLength={128} placeholder={signUp ? "Minimum 12 caractere" : "Parola contului tău"} disabled={busy} /><Button type="button" variant="ghost" size="icon-sm" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Ascunde parola" : "Arată parola"}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</Button></div></label>
          {signUp && <label htmlFor="auth-confirm">Confirmă parola<div className="auth-field"><LockKeyhole size={18} /><Input id="auth-confirm" name="confirmPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={128} placeholder="Repetă parola" disabled={busy} /></div></label>}
          {!signUp && <label className="auth-remember"><input type="checkbox" name="rememberMe" defaultChecked disabled={busy} /> Rămâi conectat</label>}
          {error && <p className="auth-form-error" role="alert">{error}</p>}
          <Button type="submit" className="auth-submit" disabled={busy}>{busy ? <LoaderCircle size={18} className="animate-spin" /> : <>{signUp ? "Creează contul" : "Conectează-te"}<ArrowRight size={18} /></>}</Button>
        </form>
      </section>
    </div>
  </main>;
}
