"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { SourceLogo } from "@/components/source-logo";
import { Button } from "@/components/ui/button";
import type { CustomBundle } from "@/lib/custom-bundles";

type BundleManagerProps = {
  bundles: CustomBundle[];
  onChange: (bundles: CustomBundle[]) => void;
  selectedId?: string;
  onSelect?: (bundle: CustomBundle) => void;
  onBusyChange?: (busy: boolean) => void;
};

export function BundleManager({ bundles, onChange, selectedId, onSelect, onBusyChange }: BundleManagerProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [urls, setUrls] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const urlsInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    if (!editing) {
      nameInput.current?.focus();
      return;
    }

    const field = urlsInput.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [open, editing]);

  function close() {
    setOpen(false);
    setEditing(null);
    setName("");
    setUrls("");
    setError("");
  }

  function edit(bundle: CustomBundle) {
    setEditing(bundle.id);
    setName(bundle.name);
    setUrls(bundle.stores.map(store => store.url).join("\n"));
    setError("");
    setOpen(true);
  }

  function updateBusy(value: boolean) {
    setBusy(value);
    onBusyChange?.(value);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    updateBusy(true);
    setError("");
    try {
      const response = await fetch("/api/bundles", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: editing ?? undefined, name, urls: urls.split("\n").map(url => url.trim()).filter(Boolean) }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || "Nu am putut salva bundleul.");
      }
      const { bundle }: { bundle: CustomBundle } = await response.json();
      onChange(editing ? bundles.map(item => item.id === editing ? bundle : item) : [...bundles, bundle]);
      close();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Nu am putut salva bundleul.");
    } finally {
      updateBusy(false);
    }
  }

  async function remove(id: string) {
    updateBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/bundles?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Nu am putut șterge bundleul.");
      onChange(bundles.filter(bundle => bundle.id !== id));
      if (editing === id) close();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Nu am putut șterge bundleul.");
    } finally {
      updateBusy(false);
    }
  }

  return <div className="bundle-manager">
    <Button type="button" variant="outline" disabled={busy} onClick={() => open ? close() : setOpen(true)} aria-expanded={open}>
      {open ? "Închide editorul" : "+ Creează bundle"}
    </Button>
    {open && <form onSubmit={save} className="bundle-editor">
      <label>Numele bundleului<input ref={nameInput} disabled={busy} value={name} onChange={event => setName(event.target.value)} required maxLength={60} placeholder="Magazinele mele" /></label>
      <label>URL-urile magazinelor, câte unul pe rând<textarea ref={urlsInput} disabled={busy} value={urls} onChange={event => setUrls(event.target.value)} required rows={4} maxLength={7500} placeholder={"https://www.zara.com/ro/ro/\nhttps://www.emag.ro/"} /></label>
      <p>{editing ? "Pentru a adăuga un site, scrie URL-ul pe un rând nou. Poți avea până la 5 site-uri." : "Adaugă între 1 și 5 magazine."}</p>
      <Button disabled={busy} type="submit">{busy ? "Se salvează…" : editing ? "Salvează modificările" : "Salvează bundleul"}</Button>
      {error && <p role="alert" className="auth-error">{error}</p>}
    </form>}
    {bundles.length === 0 && !open && <p className="custom-bundle-hint">Nu ai încă bundle-uri salvate.</p>}
    {bundles.length > 0 && <ul className="saved-bundle-list">
      {bundles.map(bundle => <li key={bundle.id}>
        <div className="saved-bundle-details">
          <strong>{bundle.name}</strong>
          {bundle.stores.map(store => <div key={store.id} className="saved-bundle-store">
            <SourceLogo source={store.id} name={store.name} url={store.url} logoUrl={store.logoUrl} />
            <a href={store.url} target="_blank" rel="noopener noreferrer">{store.name}</a>
          </div>)}
        </div>
        <div className="saved-bundle-actions">
          {onSelect && <button type="button" disabled={busy} aria-label={`Folosește ${bundle.name}`} aria-pressed={selectedId === bundle.id} onClick={() => onSelect(bundle)}>{selectedId === bundle.id ? "Selectat" : "Folosește"}</button>}
          <button type="button" disabled={busy} aria-label={`Editează ${bundle.name}`} onClick={() => edit(bundle)}>Editează</button>
          <button type="button" disabled={busy} aria-label={`Șterge ${bundle.name}`} onClick={() => remove(bundle.id)}>Șterge</button>
        </div>
      </li>)}
    </ul>}
    {error && !open && <p role="alert" className="auth-error">{error}</p>}
  </div>;
}
