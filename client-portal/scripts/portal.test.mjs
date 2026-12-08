import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { all, connect, createRequest, createTicket, invoices, issueReset, moscowDate, one, owned, readNotice, reply, resetPassword, seed, session, signIn, signOut } from '../lib/portal.mjs';
import { refreshOrganization, simulate } from '../lib/events.mjs';

const representative = { id: 'rep', org: 'north', role: 'representative', name: 'Алексей Волков' };
const request = (values = {}) => ({ key: randomUUID(), type: 'rental', service: '', tariff: 'start', details: '', desired: '', ...values });
const today = moscowDate();
const future = moscowDate(new Date(Date.now() + 50 * 86400000));

function fixture(t) {
  const db = connect(':memory:');
  t.after(() => db.close());
  seed(db);
  return db;
}

test('Роли, границы организации и восстановление доступа', (t) => {
  const db = fixture(t);
  const secret = signIn(db, 'client@vpk.example', 'DemoVpk2026!');
  const user = session(db, secret);
  assert.equal(user.org, 'north');
  assert.throws(() => owned(db, 'documents', 'north', 'DOC-Д-206'), { status: 404 });
  assert.throws(() => createRequest(db, user, request({ type: 'pause', service: 'VPS-206' })), { status: 404 });
  assert.throws(() => createTicket(db, user, { key: 'ticket', title: 'Вопрос', body: 'Текст', service: 'VPS-206' }), { status: 404 });
  const viewer = session(db, signIn(db, 'viewer@vpk.example', 'DemoVpk2026!'));
  assert.throws(() => createRequest(db, viewer, request()), { status: 403 });
  let link;
  issueReset(db, 'client@vpk.example', (_, value) => { link = value; });
  resetPassword(db, link, 'changed-password');
  assert.equal(session(db, secret), undefined);
  assert.throws(() => resetPassword(db, link, 'changed-password'));
  const changed = signIn(db, 'client@vpk.example', 'changed-password');
  signOut(db, changed);
  assert.equal(session(db, changed), undefined);
});

test('Аренда, согласованное изменение и выдача доступа', (t) => {
  const db = fixture(t);
  const payload = request();
  const id = createRequest(db, representative, payload);
  assert.equal(createRequest(db, representative, payload), id);
  assert.equal(owned(db,'requests','north',id).status, 'received');
  simulate(db, 'review', 'status', [id,'review']);
  simulate(db, 'work', 'status', [id,'work']);
  simulate(db, 'active', 'activate', [id,'VPS-TEST','Д-104','-',future]);
  assert.equal(simulate(db, 'active', 'activate', [id,'VPS-TEST','Д-104','-',future]), false);
  assert.equal(owned(db,'services','north','VPS-TEST').status,'active');

  const change = createRequest(db, representative, request({ type: 'plan', service: 'VPS-TEST', tariff: 'pro' }));
  simulate(db,'plan-review','status',[change,'review']);
  simulate(db,'plan-work','status',[change,'work']);
  simulate(db,'plan-date','change',[change,future]);
  refreshOrganization(db,'north');
  assert.equal(owned(db,'services','north','VPS-TEST').tariff,'start');
  simulate(db,'new-plan-date','change',[change,today]);
  assert.equal(owned(db,'services','north','VPS-TEST').tariff,'pro');

  const access = createRequest(db, representative, request({ type: 'access', service: 'VPS-TEST' }));
  assert.equal(createRequest(db, representative, request({ type: 'access', service: 'VPS-TEST' })),access);
  assert.equal(owned(db,'requests','north',access).instruction,null);
  simulate(db,'check-access','status',[access,'review']);
  simulate(db,'grant','grant',[access]);
  assert.match(owned(db,'requests','north',access).instruction,/192\.0\.2\.60/);
});

test('Частичный платёж, сбой обмена и повторная доставка', (t) => {
  const db = fixture(t);
  const bill = () => invoices(db,'north').find((entry) => entry.id === 'С-041');
  assert.equal(bill().remaining,214800);
  assert.equal(bill().overdue,true);
  assert.match(owned(db,'documents','north','DOC-С-041').body,/4148/);
  const last = one(db,'SELECT updated FROM integration').updated;
  simulate(db,'down','outage',[]);
  assert.equal(one(db,'SELECT updated FROM integration').updated,last);
  assert.throws(() => simulate(db,'incoming','pay',['С-041','100000']));
  assert.equal(bill().remaining,214800);
  simulate(db,'up','recover',[]);
  assert.equal(simulate(db,'incoming','pay',['С-041','100000']),true);
  assert.equal(simulate(db,'incoming','pay',['С-041','100000']),false);
  assert.equal(bill().remaining,114800);
  seed(db);
  assert.equal(bill().remaining,114800);
});

test('Переписка, ответ клиента и отметка уведомления', (t) => {
  const db = fixture(t);
  const id = createTicket(db, representative, { key: 'new', service: 'VPS-104', title: 'Резервная копия', body: 'Нужна проверка' });
  simulate(db,'reply','answer',[id,'waiting','Укажите дату']);
  const notice = readNotice(db,representative,'support-reply');
  assert.equal(notice.href,'/support/'+id);
  assert.equal(one(db,"SELECT notice FROM notice_reads WHERE user='rep'").notice,'support-reply');
  reply(db,representative,{ key: 'client-reply', id, body: 'Сегодня' });
  assert.equal(owned(db,'tickets','north',id).status,'work');
  simulate(db,'close','answer',[id,'closed','Проверка завершена']);
  assert.equal(all(db,'SELECT * FROM messages WHERE ticket=?',id).length,4);
  assert.throws(() => reply(db,representative,{ key: 'late', id, body: 'Ответ' }));
});
