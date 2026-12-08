import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActionForm, NavigationStatus } from './forms';

export type User = { id: string; org: string; name: string; email: string; role: string; organization: string };
export const url = (section: string, id: string) => '/'+section+'/'+encodeURIComponent(id);
export const money = (kopecks: number) => new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', minimumFractionDigits: kopecks % 100 ? 2 : 0,
}).format(kopecks / 100);
export const date = (value: string | null) => value ? new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow' }).format(new Date(value)) : '—';
export const time = (value: string) => new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow' }).format(new Date(value));

export const navigation = [
  ['', 'Обзор', '⌂'], ['services','Услуги','▤'], ['tariffs','Тарифы','◈'], ['requests','Заявки','▣'],
  ['billing','Счета и платежи','₽'], ['documents','Договоры и документы','▧'], ['support','Поддержка','◎'],
  ['notices','Уведомления','◌'], ['profile','Профиль','◉'],
] as const;

export function Brand() {
  return <Link href="/" className="brand"><span className="brand-icon" aria-hidden="true"><i/><i/><i/></span><span>ВПК<small>Личный кабинет</small></span></Link>;
}

export function Shell({ user, section, unread, children }: { user: User; section: string; unread: number; children: ReactNode }) {
  return <div className="shell">
    <aside className="sidebar">
      <Brand/>
      <nav aria-label="Основная навигация">{navigation.map(([path,label,icon]) =>
        <Link key={path} href={'/'+path} aria-current={section === path ? 'page' : undefined}>
          <span className="nav-icon" aria-hidden="true">{icon}</span>{label}
          {path === 'notices' && unread > 0 && <span className="nav-count" aria-label={unread+' непрочитанных'}>{unread}</span>}
          <NavigationStatus/>
        </Link>,
      )}</nav>
      <div className="sidebar-bottom"><span className="avatar">{user.name.split(' ').map(part => part[0]).slice(0,2).join('')}</span>
        <div><Link href="/profile">{user.name}</Link><small>{roleName(user)}</small></div>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar"><span className="org-label">{user.organization}</span>
        <Link href="/notices" className="top-notices">Уведомления{unread > 0 && <span className="count">{unread}</span>}</Link>
      </header>
      <main id="main" className="content">{children}</main>
    </div>
  </div>;
}

export function roleName(user: User) {
  return user.role === 'representative' ? 'Представитель' : 'Наблюдатель';
}

export function Heading({ title, text, action, back }: { title: string; text?: string; action?: ReactNode; back?: [string,string] }) {
  return <header className="heading">
    {back && <Link className="breadcrumb" href={back[0]}>{back[1]}</Link>}
    <div><div><h1>{title}</h1>{text && <p>{text}</p>}</div>{action}</div>
  </header>;
}

export function Panel({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="panel">{(title || action) && <header className="panel-heading"><h2>{title}</h2>{action}</header>}{children}</section>;
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: string }) {
  return <span className={'badge '+tone}>{children}</span>;
}

export function Fields({ fields }: { fields: [string,ReactNode][] }) {
  return <dl className="fields">{fields.map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}

export function Table({ headers, rows, empty = 'Записей пока нет.' }: { headers: string[]; rows: ReactNode[][]; empty?: string }) {
  if (!rows.length) return <p className="empty">{empty}</p>;
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Таблица данных"><table><thead><tr>{headers.map((header) => <th scope="col" key={header}>{header}</th>)}</tr></thead>
    <tbody>{rows.map((row,i) => <tr key={i}>{row.map((cell,j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>;
}

export function ButtonLink({ href, children, secondary = false }: { href: string; children: ReactNode; secondary?: boolean }) {
  return <Link href={href} className={secondary ? 'button secondary' : 'button'}>{children}</Link>;
}

export function Auth({ section, recovery, changed }: { section: string; recovery?: string; changed?: boolean }) {
  const login = section === 'login';
  return <main className="auth-page">
    <div className="auth-brand"><Brand/><h1>Услуги ВПК<br/>в личном кабинете</h1><p>Серверы, счета и поддержка вашей организации.</p></div>
    <section className="auth-card">
      <h2>{login ? 'Вход в кабинет' : 'Восстановление доступа'}</h2>
      {changed && <p className="feedback" role="status">Пароль обновлён. Войдите с новым паролем.</p>}
      {login ? <>
        <ActionForm action="login" label="Войти">
          <label>Электронная почта<input type="email" name="email" autoComplete="username" required/></label>
          <label>Пароль<input type="password" name="password" autoComplete="current-password" required/></label>
        </ActionForm>
        <Link href="/reset">Забыли пароль?</Link>
        <details><summary>Демонстрационные учётные записи</summary>
          <p>Представитель — <code>client@vpk.example</code></p>
          <p>Наблюдатель — <code>viewer@vpk.example</code></p>
          <p>Пароль — <code>DemoVpk2026!</code></p>
        </details>
      </> : <>
        {recovery ? <ActionForm action="new-password" label="Сохранить пароль" name="token" value={recovery}>
          <label>Новый пароль<input type="password" name="password" minLength={10} maxLength={128} autoComplete="new-password" required/></label>
        </ActionForm> : <ActionForm action="reset" label="Отправить ссылку">
          <label>Электронная почта<input type="email" name="email" autoComplete="username" required/></label>
        </ActionForm>}
        <Link href="/login">Вернуться ко входу</Link>
      </>}
    </section>
  </main>;
}
