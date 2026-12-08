'use client';

import { useLinkStatus } from 'next/link';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';

export function NavigationStatus() {
  const { pending } = useLinkStatus();
  return pending ? <span className="navigation-status" role="status">Загрузка…</span> : null;
}

export function ActionForm({ action, children, label, compact = false, secondary = false, name, value }: {
  action: string;
  children?: ReactNode;
  label: string;
  compact?: boolean;
  secondary?: boolean;
  name?: string;
  value?: string;
}) {
  const key = useRef('');
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    const form = event.currentTarget;
    key.current ||= crypto.randomUUID();
    try {
      const payload = Object.fromEntries(new FormData(form));
      const response = await fetch('/api/'+action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, key: key.current }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Действие не удалось выполнить.');
        return;
      }
      if (data.clear) form.reset();
      key.current = '';
      if (data.href) window.location.assign(data.href);
      if (data.message) setMessage(data.message);
    } catch {
      setError('Не удалось связаться с сервером. Повторите отправку.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <form className={compact ? 'compact-form' : 'form-stack'} onSubmit={submit} aria-busy={busy}>
    {children}
    {name && <input type="hidden" name={name} value={value}/>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {message && <p className="feedback" role="status">{message}</p>}
    <button className={secondary ? 'button secondary' : 'button'} disabled={busy}>{busy ? 'Выполняется…' : label}</button>
  </form>;
}
