import { PortalError, accessType, all, invoices, moscowDate, one, owned, run, serviceActions, timestamp, transaction } from './portal.mjs';

const transitions = {
  received: ['review','rejected','cancelled'],
  review: ['payment','work','rejected','cancelled'],
  payment: ['work','rejected','cancelled'],
  work: ['rejected','cancelled'],
};
const accessTransitions = { received: ['review','rejected'], review: ['rejected'] };

function updateRequest(db, request, status, note) {
  const now = timestamp();
  run(db, 'UPDATE requests SET status=?,updated=? WHERE id=?', status, now, request.id);
  run(db, 'INSERT INTO history(request,status,note,at) VALUES (?,?,?,?)', request.id, status, note, now);
  run(db, 'INSERT INTO notices VALUES (?,?,?,?,?,?)', 'request-'+request.id+'-'+status, request.org,
    'Изменение статуса заявки', request.id+' · '+note, '/requests/'+request.id, now);
}

function validFuture(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(date).toJSON()?.slice(0, 10) === date && date >= moscowDate();
}

function applyChanges(db, org) {
  const changes = all(db, "SELECT * FROM requests WHERE org=? AND status='work' AND effective<=? ORDER BY effective,updated,id", org, moscowDate());
  for (const change of changes) {
    const service = owned(db, 'services', org, change.service);
    if (!serviceActions(service.status).includes(change.type)) {
      updateRequest(db, change, 'rejected', 'Статус услуги изменился. Подайте новую заявку при необходимости.');
      continue;
    }
    if (change.type === 'plan') run(db, 'UPDATE services SET tariff=? WHERE id=?', change.tariff, service.id);
    if (change.type === 'renewal') run(db, 'UPDATE services SET until=? WHERE id=?', change.desired, service.id);
    const status = { pause: 'paused', resume: 'active', terminate: 'ended' }[change.type] || service.status;
    run(db, 'UPDATE services SET status=?,updated=? WHERE id=?', status, timestamp(), service.id);
    updateRequest(db, change, 'done', 'Согласованное изменение применено');
  }
}

export function refreshOrganization(db, org) {
  if (one(db, 'SELECT stale FROM integration WHERE id=1')?.stale) return;
  if (one(db, "SELECT id FROM requests WHERE org=? AND status='work' AND effective<=? LIMIT 1", org, moscowDate())) {
    transaction(db, () => {
      if (!one(db, 'SELECT stale FROM integration WHERE id=1')?.stale) applyChanges(db, org);
    });
  }
  const today = moscowDate();
  const horizon = moscowDate(new Date(Date.now() + 7 * 86400000));
  const withinWeek = (day) => day >= today && day <= horizon;
  const insertReminder = (id, title, body, href) => run(db, 'INSERT OR IGNORE INTO notices VALUES (?,?,?,?,?,?)',
    id, org, title, body, href, timestamp());
  for (const invoice of invoices(db, org)) {
    if (invoice.remaining && withinWeek(invoice.due)) {
      insertReminder('due-'+invoice.id+'-'+invoice.due, 'Приближается срок оплаты',
        'Счёт '+invoice.id+' нужно оплатить до '+invoice.due+'.', '/billing/'+invoice.id);
    }
  }
  for (const contract of all(db, 'SELECT id,until FROM contracts WHERE org=? AND until BETWEEN ? AND ?', org, today, horizon)) {
    insertReminder('contract-end-'+contract.id+'-'+contract.until, 'Окончание договора',
      'Договор '+contract.id+' действует до '+contract.until+'.', '/documents/contracts/'+contract.id);
  }
  for (const service of all(db, "SELECT id,name,until FROM services WHERE org=? AND status='active' AND until BETWEEN ? AND ?", org, today, horizon)) {
    insertReminder('service-end-'+service.id+'-'+service.until, 'Окончание аренды',
      service.name+' · срок аренды истекает '+service.until+'.', '/services/'+service.id);
  }
}

const adapters = {
  status(db, eventId, [id, status, note]) {
    const request = one(db, 'SELECT * FROM requests WHERE id=?', id);
    if (!request) throw new PortalError('Заявка не найдена.');
    const allowed = accessType(request.type) ? accessTransitions : transitions;
    if (!allowed[request.status]?.includes(status)) throw new PortalError('Недопустимый переход статуса.');
    if (status === 'rejected' && !note) throw new PortalError('Укажите пояснение для клиента.');
    updateRequest(db, request, status, note || 'ВПК обновила статус заявки');
  },
  activate(db, eventId, [id, serviceId, contractId, tariffId, until]) {
    const request = one(db, 'SELECT * FROM requests WHERE id=?', id);
    if (!request || request.type !== 'rental' || request.status !== 'work') throw new PortalError('Нужна заявка на аренду в статусе «В работе».');
    owned(db, 'contracts', request.org, contractId);
    const tariff = one(db, 'SELECT * FROM tariffs WHERE id=?', tariffId === '-' ? request.tariff : tariffId);
    if (!tariff || !serviceId || !validFuture(until)) throw new PortalError('Укажите ID услуги, тариф и дату окончания.');
    run(db, 'INSERT INTO services VALUES (?,?,?,?,?,?,?,?,?,?)', serviceId, request.org, tariff.id, contractId,
      tariff.name, 'active', moscowDate(), until, tariff.kind === 'Выделенный' ? '192.0.2.61' : '192.0.2.60', timestamp());
    run(db, 'UPDATE requests SET service=?,tariff=?,effective=? WHERE id=?', serviceId, tariff.id, moscowDate(), id);
    updateRequest(db, request, 'done', 'Сервер подключён');
  },
  change(db, eventId, [id, effective, until]) {
    const request = one(db, 'SELECT * FROM requests WHERE id=?', id);
    if (!request?.service || request.status !== 'work' || !validFuture(effective)) throw new PortalError('Нужна заявка на изменение в работе и дата вступления в силу.');
    const service = owned(db, 'services', request.org, request.service);
    if (!serviceActions(service.status).includes(request.type) || accessType(request.type)) throw new PortalError('Действие недоступно.');
    if (request.type === 'renewal' && (!validFuture(until) || until <= service.until || until <= effective)) {
      throw new PortalError('Укажите новую дату окончания после текущего срока и даты изменения.');
    }
    run(db, 'UPDATE requests SET effective=?,desired=?,updated=? WHERE id=?',
      effective, request.type === 'renewal' ? until : request.desired, timestamp(), id);
    run(db, 'INSERT INTO history(request,status,note,at) VALUES (?,?,?,?)', id, 'work', 'Изменение согласовано на '+effective, timestamp());
    applyChanges(db, request.org);
  },
  grant(db, eventId, [id]) {
    const request = one(db, 'SELECT * FROM requests WHERE id=?', id);
    if (!request || !accessType(request.type) || request.status !== 'review') throw new PortalError('Нужна заявка на доступ на проверке.');
    const service = owned(db, 'services', request.org, request.service);
    if (service.status !== 'active') throw new PortalError('Услуга должна быть активна.');
    run(db, 'UPDATE requests SET instruction=? WHERE id=?', 'Тестовый адрес: '+(service.address || '192.0.2.60')+
      '. Согласуйте способ подключения и данные пользователя с администратором вашей организации.', id);
    updateRequest(db, request, 'granted', 'Инструкция по доступу опубликована');
    run(db, 'INSERT INTO audit(user,action,object,result,at) VALUES (?,?,?,?,?)', 'local-admin', 'Выдача доступа', id, 'ok', timestamp());
  },
  pay(db, eventId, [id, value]) {
    const amount = Number(value);
    const invoice = one(db, 'SELECT * FROM invoices WHERE id=?', id);
    const paid = one(db, 'SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE invoice=?', id).total;
    if (!invoice || invoice.cancelled || !Number.isSafeInteger(amount) || amount <= 0 || amount > invoice.amount-paid) {
      throw new PortalError('Укажите сумму в копейках в пределах остатка действующего счёта.');
    }
    run(db, 'INSERT INTO payments VALUES (?,?,?,?)', eventId, id, amount, timestamp());
  },
  answer(db, eventId, [id, status, body]) {
    const ticket = one(db, 'SELECT * FROM tickets WHERE id=?', id);
    if (!ticket || ticket.status === 'closed' || !['work','waiting','closed'].includes(status) || !body) {
      throw new PortalError('Нужны открытое обращение, новый статус и текст ответа.');
    }
    run(db, 'INSERT INTO messages(ticket,author,body,at) VALUES (?,?,?,?)', id, 'Поддержка ВПК', body, timestamp());
    run(db, 'UPDATE tickets SET status=?,result=?,updated=? WHERE id=?', status, status === 'closed' ? body : null, timestamp(), id);
    run(db, 'INSERT INTO notices VALUES (?,?,?,?,?,?)', 'support-'+eventId, ticket.org, 'Ответ поддержки',
      'По обращению '+id+' есть ответ.', '/support/'+id, timestamp());
  },
};

export function simulate(db, eventId, command, args) {
  if (!eventId) throw new PortalError('Укажите уникальный идентификатор события.');
  return transaction(db, () => {
    if (one(db, 'SELECT id FROM events WHERE id=?', eventId)) return false;
    if (command === 'outage') run(db, 'UPDATE integration SET stale=1 WHERE id=1');
    else if (command === 'recover') run(db, 'UPDATE integration SET stale=0,updated=? WHERE id=1', timestamp());
    else {
      if (!Object.hasOwn(adapters, command)) throw new PortalError('Неизвестный тип события.');
      if (one(db, 'SELECT stale FROM integration WHERE id=1')?.stale) throw new PortalError('Обмен приостановлен. Восстановите его и повторите событие.');
      adapters[command](db, eventId, args);
      run(db, 'UPDATE integration SET updated=? WHERE id=1', timestamp());
    }
    run(db, 'INSERT INTO events VALUES (?,?)', eventId, timestamp());
    return true;
  });
}
