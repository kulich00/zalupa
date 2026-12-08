import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const requestTypes = {
  rental: 'Новая аренда', renewal: 'Продление', plan: 'Смена тарифа',
  pause: 'Приостановка', resume: 'Возобновление', terminate: 'Прекращение',
  access: 'Получение доступа', restore: 'Восстановление доступа',
};
export const requestLabels = {
  received: 'Принята', review: 'На рассмотрении', payment: 'Ожидает оплаты', work: 'В работе',
  done: 'Выполнена', rejected: 'Отклонена', cancelled: 'Отменена', granted: 'Доступ выдан',
};
export const serviceLabels = { preparing: 'Готовится', active: 'Активна', paused: 'Приостановлена', ended: 'Завершена' };
export const ticketLabels = { open: 'Открыто', work: 'В работе', waiting: 'Ожидает ответа клиента', closed: 'Закрыто' };
export const documentLabels = { contract: 'Договор', invoice: 'Счёт', closing: 'Закрывающий документ' };
export const accessType = (type) => type === 'access' || type === 'restore';
export const timestamp = () => new Date().toISOString();
export const moscowDate = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(date);
const offsetDate = (days) => moscowDate(new Date(Date.now() + days * 86_400_000));
const shortId = (prefix) => prefix + '-' + randomUUID().slice(0, 8).toUpperCase();
const hash = (value) => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('hex');
const dataPath = () => resolve(/* turbopackIgnore: true */ process.env.VPK_DB || 'data/portal.sqlite');

export class PortalError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function connect(path = dataPath()) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
  return db;
}

export const one = (db, sql, ...params) => db.prepare(sql).get(...params);
export const all = (db, sql, ...params) => db.prepare(sql).all(...params);
export const run = (db, sql, ...params) => db.prepare(sql).run(...params);

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function migrate(db) {
  transaction(db, () => {
    if (one(db, 'PRAGMA user_version').user_version === 0) {
      db.exec(readFileSync(resolve('db/001-initial.sql'), 'utf8'));
      db.exec('PRAGMA user_version=1');
    }
  });
}

function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}

function correctPassword(password, stored) {
  const salt = stored.split(':')[0];
  return timingSafeEqual(Buffer.from(passwordHash(password, salt)), Buffer.from(stored));
}

function audit(db, user, action, object, result = 'ok') {
  run(db, 'INSERT INTO audit(user,action,object,result,at) VALUES (?,?,?,?,?)', user, action, object, result, timestamp());
}

export function signIn(db, email, password) {
  const user = one(db, 'SELECT * FROM users WHERE email=?', email.toLowerCase());
  if (!user || !correctPassword(password, user.password)) {
    if (user) audit(db, user.id, 'Вход', user.id, 'отказ');
    throw new PortalError('Проверьте почту и пароль.', 401);
  }
  return transaction(db, () => {
    const secret = token();
    run(db, 'INSERT INTO sessions VALUES (?,?,?)', hash(secret), user.id, Date.now() + 8 * 3_600_000);
    audit(db, user.id, 'Вход', user.id);
    return secret;
  });
}

export function session(db, secret) {
  if (!secret) return undefined;
  return one(db, `SELECT u.id,u.org,u.name,u.email,u.role,o.name AS organization
    FROM sessions s JOIN users u ON u.id=s.user JOIN organizations o ON o.id=u.org
    WHERE s.token=? AND s.expires>?`, hash(secret), Date.now());
}

export function signOut(db, secret) {
  if (secret) run(db, 'DELETE FROM sessions WHERE token=?', hash(secret));
}

export function issueReset(db, email, deliver) {
  const user = one(db, 'SELECT id,email FROM users WHERE email=?', email.toLowerCase());
  if (!user) return;
  const secret = token();
  transaction(db, () => {
    run(db, 'DELETE FROM resets WHERE user=?', user.id);
    run(db, 'INSERT INTO resets VALUES (?,?,?)', hash(secret), user.id, Date.now() + 30 * 60_000);
  });
  deliver(user.email, secret);
}

export function resetPassword(db, secret, password) {
  if (password.length < 10) throw new PortalError('Введите пароль длиной от 10 символов.');
  transaction(db, () => {
    const reset = one(db, 'SELECT user FROM resets WHERE token=? AND expires>?', hash(secret), Date.now());
    if (!reset) throw new PortalError('Срок ссылки истёк. Запросите новую ссылку.');
    run(db, 'UPDATE users SET password=? WHERE id=?', passwordHash(password), reset.user);
    run(db, 'DELETE FROM resets WHERE user=?', reset.user);
    run(db, 'DELETE FROM sessions WHERE user=?', reset.user);
  });
}

const ownedTables = new Set(['requests', 'services', 'contracts', 'documents', 'invoices', 'tickets', 'notices']);
export function owned(db, table, org, id) {
  if (!ownedTables.has(table)) throw new Error('Unsupported table');
  const row = one(db, 'SELECT * FROM ' + table + ' WHERE org=? AND id=?', org, id);
  if (!row) throw new PortalError('Запись не найдена.', 404);
  if (row.contract) owned(db, 'contracts', org, row.contract);
  if (row.invoice) owned(db, 'invoices', org, row.invoice);
  if (row.service) owned(db, 'services', org, row.service);
  return row;
}

export function serviceActions(status) {
  if (status === 'active') return ['renewal','plan','pause','terminate','access','restore'];
  if (status === 'paused') return ['resume','terminate'];
  return [];
}

const notice = (db, org, title, body, href) =>
  run(db, 'INSERT INTO notices VALUES (?,?,?,?,?,?)', shortId('N'), org, title, body, href, timestamp());

function history(db, id, status, note) {
  run(db, 'INSERT INTO history(request,status,note,at) VALUES (?,?,?,?)', id, status, note, timestamp());
}

function requireRepresentative(user) {
  if (user.role !== 'representative') throw new PortalError('Это действие доступно представителю организации.', 403);
}

function once(db, user, operation, key, work) {
  if (!key || key.length > 100) throw new PortalError('Обновите форму и повторите отправку.');
  return transaction(db, () => {
    const saved = one(db, 'SELECT result FROM submission_keys WHERE org=? AND operation=? AND key=?', user.org, operation, key);
    if (saved) return saved.result;
    const result = work();
    run(db, 'INSERT INTO submission_keys VALUES (?,?,?,?)', user.org, operation, key, result);
    return result;
  });
}

function tariffById(db, id) {
  const tariff = one(db, 'SELECT * FROM tariffs WHERE id=?', id);
  if (!tariff) throw new PortalError('Выберите доступный тариф.');
  return tariff;
}

function validDate(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(date).toJSON()?.slice(0, 10) === date;
}

export function createRequest(db, user, input) {
  requireRepresentative(user);
  return once(db, user, 'request', input.key, () => {
    const { type, details, desired } = input;
    if (!Object.hasOwn(requestTypes, type)) throw new PortalError('Выберите тип заявки.');
    const service = type === 'rental' ? null : owned(db, 'services', user.org, input.service);
    if (accessType(type)) {
      const current = one(db, "SELECT id FROM requests WHERE service=? AND type=? AND status IN ('received','review')", service.id, type);
      if (current) return current.id;
    }
    if (service && !serviceActions(service.status).includes(type)) throw new PortalError('Действие недоступно для текущего статуса услуги.');
    const tariff = (type === 'rental' || type === 'plan') && input.tariff ? tariffById(db, input.tariff) : null;
    if (type === 'plan' && (!tariff || tariff.id === service.tariff)) throw new PortalError('Выберите новый тариф.');
    if (type === 'rental' && !tariff && !details) throw new PortalError('Опишите, какой сервер вам нужен.');
    if (desired && (!validDate(desired) || desired < moscowDate())) throw new PortalError('Укажите сегодняшнюю или будущую дату.');
    const id = shortId('З');
    run(db, `INSERT INTO requests(id,org,type,status,service,tariff,details,desired,updated)
      VALUES (?,?,?,'received',?,?,?,?,?)`, id, user.org, type, service?.id ?? null,
      tariff?.id ?? null, details, desired || null, timestamp());
    history(db, id, 'received', 'Заявка зарегистрирована');
    audit(db, user.id, 'Создание заявки', id);
    return id;
  });
}

export function createTicket(db, user, input) {
  requireRepresentative(user);
  return once(db, user, 'ticket', input.key, () => {
    if (!input.title || !input.body) throw new PortalError('Укажите тему и опишите вопрос.');
    if (input.service) owned(db, 'services', user.org, input.service);
    const id = shortId('О');
    run(db, "INSERT INTO tickets(id,org,service,title,status,updated) VALUES (?,?,?,?,'open',?)",
      id, user.org, input.service || null, input.title, timestamp());
    run(db, 'INSERT INTO messages(ticket,author,body,at) VALUES (?,?,?,?)', id, user.name, input.body, timestamp());
    return id;
  });
}

export function reply(db, user, input) {
  requireRepresentative(user);
  return once(db, user, 'reply', input.key, () => {
    const ticket = owned(db, 'tickets', user.org, input.id);
    if (ticket.status === 'closed') throw new PortalError('Обращение закрыто.');
    if (!input.body) throw new PortalError('Введите сообщение.');
    run(db, 'INSERT INTO messages(ticket,author,body,at) VALUES (?,?,?,?)', ticket.id, user.name, input.body, timestamp());
    run(db, "UPDATE tickets SET updated=?,status=CASE WHEN status='waiting' THEN 'work' ELSE status END WHERE id=?", timestamp(), ticket.id);
    return ticket.id;
  });
}

export function readNotice(db, user, id) {
  const row = owned(db, 'notices', user.org, id);
  run(db, 'INSERT OR IGNORE INTO notice_reads VALUES (?,?)', user.id, row.id);
  return row;
}

export function invoices(db, org) {
  return all(db, `SELECT i.*, COALESCE(SUM(p.amount),0) AS paid FROM invoices i
    LEFT JOIN payments p ON p.invoice=i.id WHERE i.org=? GROUP BY i.id ORDER BY i.due,i.id`, org)
    .map((invoice) => {
      const remaining = invoice.cancelled ? 0 : Math.max(0, invoice.amount - invoice.paid);
      return {
        ...invoice, remaining, overdue: remaining > 0 && invoice.due < moscowDate(),
        label: invoice.cancelled ? 'Отменён' : remaining === 0 ? 'Оплачен' : invoice.paid ? 'Частично оплачен' : 'К оплате',
      };
    });
}

export function seed(db) {
  migrate(db);
  transaction(db, () => {
    if (one(db, "SELECT id FROM organizations WHERE id='north'")) return;
    const now = timestamp();
    for (const [id, name] of [['north','Северный Контур'],['pixel','Пиксель Маяк'],['atlas','Атлас Данных']]) {
      run(db, 'INSERT INTO organizations VALUES (?,?)', id, name);
    }
    for (const [id, org, name, email, role] of [
      ['rep','north','Алексей Волков','client@vpk.example','representative'],
      ['viewer','north','Мария Соколова','viewer@vpk.example','viewer'],
      ['other','pixel','Ирина Орлова','other@vpk.example','representative'],
      ['atlas-rep','atlas','Павел Мельников','atlas@vpk.example','representative'],
    ]) run(db, 'INSERT INTO users VALUES (?,?,?,?,?,?)', id, org, name, email, passwordHash('DemoVpk2026!'), role);
    for (const tariff of [
      ['start','VPS Start','VPS/VDS','2 vCPU','4 ГБ','60 ГБ NVMe','Публичный IPv4',129000],
      ['pro','VPS Pro','VPS/VDS','4 vCPU','8 ГБ','120 ГБ NVMe','Публичный IPv4, резервное копирование',249000],
      ['dedicated','Dedicated D1','Выделенный','8 ядер','32 ГБ','2 × 1 ТБ SSD','Выделенное оборудование по договору',1299000],
    ]) run(db, 'INSERT INTO tariffs VALUES (?,?,?,?,?,?,?,?)', ...tariff);
    for (const [id, org] of [['Д-104','north'],['Д-206','pixel'],['Д-310','atlas']]) {
      run(db, 'INSERT INTO contracts VALUES (?,?,?,?,?)', id, org, 'Помесячная оплата по выставленному счёту.', offsetDate(-75), offsetDate(290));
      run(db, 'INSERT INTO documents VALUES (?,?,?,?,?,?,?,?)', 'DOC-'+id, org, id, null,
        'contract', 'Договор аренды '+id, offsetDate(-75), 'Демонстрационный договор аренды '+id);
    }
    run(db, 'INSERT INTO services VALUES (?,?,?,?,?,?,?,?,?,?)', 'VPS-104', 'north', 'pro', 'Д-104', 'Рабочий VPS', 'active', offsetDate(-69), offsetDate(27), '192.0.2.24', now);
    run(db, 'INSERT INTO services VALUES (?,?,?,?,?,?,?,?,?,?)', 'DS-105', 'north', 'dedicated', 'Д-104', 'Выделенный сервер D1', 'paused', offsetDate(-60), offsetDate(27), null, now);
    run(db, 'INSERT INTO services VALUES (?,?,?,?,?,?,?,?,?,?)', 'VPS-206', 'pixel', 'start', 'Д-206', 'Веб-сервер', 'active', offsetDate(-50), offsetDate(20), '192.0.2.45', now);
    for (const [id, amount, due] of [['С-041',414800,-4],['С-049',249000,9]]) {
      run(db, 'INSERT INTO invoices VALUES (?,?,?,?,?,?,0)', id, 'north', 'Д-104', amount, offsetDate(-13), offsetDate(due));
      run(db, 'INSERT INTO documents VALUES (?,?,?,?,?,?,?,?)', 'DOC-'+id, 'north', 'Д-104', id, 'invoice', 'Счёт '+id,
        offsetDate(-13), 'Счёт '+id+' на '+(amount/100)+' ₽. Получатель ООО «ВПК Демо», ИНН 0000000000, счёт 00000000000000000000.');
    }
    run(db, 'INSERT INTO payments VALUES (?,?,?,?)', 'pay-initial', 'С-041', 200000, offsetDate(-8));
    run(db, 'INSERT INTO documents VALUES (?,?,?,?,?,?,?,?)', 'DOC-АКТ-18', 'north', 'Д-104', null,
      'closing', 'Акт оказанных услуг АКТ-18', offsetDate(-13), 'Демонстрационный акт оказанных услуг по договору Д-104.');
    run(db, "INSERT INTO requests(id,org,type,status,service,desired,updated) VALUES ('З-031','north','renewal','review','VPS-104',?,?)", offsetDate(27), now);
    history(db, 'З-031', 'received', 'Заявка зарегистрирована');
    history(db, 'З-031', 'review', 'Менеджер проверяет условия договора');
    run(db, "INSERT INTO tickets VALUES ('О-014','north','VPS-104','Настройка резервного копирования','waiting',NULL,?)", now);
    run(db, 'INSERT INTO messages(ticket,author,body,at) VALUES (?,?,?,?)', 'О-014', 'Алексей Волков', 'Как проверить время последнего резервного копирования?', now);
    run(db, 'INSERT INTO messages(ticket,author,body,at) VALUES (?,?,?,?)', 'О-014', 'Поддержка ВПК', 'Уточните, за какой день нужен результат проверки.', now);
    run(db, "INSERT INTO tickets VALUES ('О-009','north','VPS-104','Проверка сетевого подключения','closed','Подключение проверено, адрес доступен.',?)", now);
    run(db, 'INSERT INTO messages(ticket,author,body,at) VALUES (?,?,?,?)', 'О-009', 'Алексей Волков', 'Проверьте доступность адреса сервера.', now);
    notice(db, 'north', 'Ответ поддержки', 'По обращению О-014 есть ответ.', '/support/О-014');
    notice(db, 'north', 'Просрочен срок оплаты', 'По счёту С-041 остался непогашенный остаток.', '/billing/С-041');
    notice(db, 'north', 'Плановые работы', 'Окно обслуживания '+offsetDate(5)+', с 02:00 до 03:00 мск.', '/notices');
    run(db, 'INSERT INTO integration VALUES (1,0,?)', now);
  });
}
