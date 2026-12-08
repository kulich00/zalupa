import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { connect, createRequest, createTicket, issueReset, owned, PortalError, readNotice, reply, resetPassword, session, signIn, signOut } from '../../../lib/portal.mjs';

export const runtime = 'nodejs';
const cookie = 'vpk_session';
type Context = { params: Promise<{ action?: string[] }> };

function failure(error: unknown) {
  if (error instanceof PortalError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error(error);
  return NextResponse.json({ error: 'Действие не удалось выполнить. Повторите попытку.' }, { status: 500 });
}

export async function GET(request: NextRequest, context: Context) {
  const [action, id, ...rest] = (await context.params).action ?? [];
  if (action !== 'document' || !id || rest.length) return new NextResponse(null, { status: 404 });
  const db = connect();
  try {
    const user = session(db, request.cookies.get(cookie)?.value);
    if (!user) throw new PortalError('Войдите в личный кабинет.', 401);
    const org = String(user.org);
    const document = owned(db, 'documents', org, id);
    return new NextResponse('\uFEFF'+String(document.body), { headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': "attachment; filename=document.txt; filename*=UTF-8''"+encodeURIComponent(id+'.txt'),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) {
    return failure(error);
  } finally {
    db.close();
  }
}

export async function POST(request: NextRequest, context: Context) {
  const [action, ...rest] = (await context.params).action ?? [];
  if (rest.length) return new NextResponse(null, { status: 404 });
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== request.headers.get('host')) {
    return failure(new PortalError('Откройте форму в личном кабинете.', 403));
  }
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return failure(new PortalError('Неверный формат отправки.', 415));
  }
  const db = connect();
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PortalError('Неверный формат формы.');
    const field = (name: string, limit = 160) => {
      const value = body[name];
      if (value == null) return '';
      if (typeof value !== 'string' || value.length > limit) throw new PortalError('Проверьте длину полей формы.');
      return name === 'password' ? value : value.trim();
    };
    const secret = request.cookies.get(cookie)?.value;
    const go = (href: string) => NextResponse.json({ href });
    if (action === 'login') {
      const response = go('/');
      const sessionToken = signIn(db, field('email',254), field('password',128));
      response.cookies.set(cookie, sessionToken, {
        httpOnly: true, sameSite: 'lax', secure: request.nextUrl.protocol === 'https:', path: '/', maxAge: 8 * 3600,
      });
      return response;
    }
    if (action === 'reset') {
      issueReset(db, field('email',254), (email: string, recovery: string) => {
        const directory = resolve('data');
        mkdirSync(directory, { recursive: true });
        appendFileSync(resolve(directory,'outbox.log'), email+' /reset/'+recovery+'\n', { mode: 0o600 });
      });
      return NextResponse.json({ message: 'Если аккаунт существует, ссылка отправлена. В прототипе письмо доступно в локальном журнале почты.' });
    }
    if (action === 'new-password') {
      resetPassword(db, field('token',64), field('password',128));
      return go('/login?changed=1');
    }
    const user = session(db, secret);
    if (!user) throw new PortalError('Войдите в личный кабинет.', 401);
    if (action === 'logout') {
      signOut(db, secret);
      const response = go('/login');
      response.cookies.delete(cookie);
      return response;
    }
    if (action === 'request') {
      const id = createRequest(db, user, {
        key: field('key'), service: field('service'), tariff: field('tariff'), type: field('type'),
        details: field('details',3000), desired: field('desired'),
      });
      return go('/requests/'+encodeURIComponent(id));
    }
    if (action === 'ticket') {
      const id = createTicket(db, user, { key: field('key'), service: field('service'), title: field('title'), body: field('body',3000) });
      return go('/support/'+encodeURIComponent(id));
    }
    if (action === 'reply') {
      const id = reply(db, user, { key: field('key'), id: field('id'), body: field('body',3000) });
      return NextResponse.json({ href: '/support/'+encodeURIComponent(id), clear: true });
    }
    if (action === 'notice') {
      const notice = readNotice(db, user, field('id'));
      return go(body.open === '1' ? String(notice.href) : '/notices');
    }
    return new NextResponse(null, { status: 404 });
  } catch (error) {
    return failure(error);
  } finally {
    db.close();
  }
}
