import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { DatabaseSync } from 'node:sqlite';
import { ActionForm } from '../forms';
import { Auth, Badge, ButtonLink, date, Fields, Heading, money, Panel, roleName, Shell, Table, time, url, type User } from '../ui';
import { accessType, all, connect, documentLabels, invoices, moscowDate, one, owned, PortalError, requestLabels, requestTypes, serviceActions, serviceLabels, session, ticketLabels } from '../../lib/portal.mjs';
import { refreshOrganization } from '../../lib/events.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Query = Record<string, string | string[] | undefined>;
type Screen = { db: DatabaseSync; user: User; canWrite: boolean; id?: string; query: Query };
type Tariff = { id: string; name: string; kind: string; cpu: string; ram: string; disk: string; extras: string; price: number };
type Service = { id: string; name: string; tariff: string; contract: string; status: keyof typeof serviceLabels; since: string | null; until: string; address: string | null; updated: string };
type RequestRow = { id: string; type: keyof typeof requestTypes; status: keyof typeof requestLabels; service: string | null; tariff: string | null; details: string; desired: string | null; effective: string | null; instruction: string | null; updated: string };
type Ticket = { id: string; title: string; service: string | null; status: keyof typeof ticketLabels; result: string | null; updated: string };
type Contract = { id: string; terms: string; since: string; until: string };
type DocumentRow = { id: string; contract: string; invoice: string | null; name: string; issued: string; type: keyof typeof documentLabels };
type Notice = { id: string; title: string; body: string; href: string; at: string; seen: number };
type Invoice = { id: string; contract: string; amount: number; remaining: number; paid: number; overdue: boolean; label: string; due: string; issued: string };

const rows = <T,>(db: DatabaseSync, sql: string, ...args: string[]) => all(db, sql, ...args) as unknown as T[];
const record = <T,>(db: DatabaseSync, sql: string, ...args: string[]) => one(db, sql, ...args) as T | undefined;
const own = <T,>({ db,user }: Screen, table: string, id: string) => owned(db, table, user.org, id) as T;
const q = (query: Query, key: string) => typeof query[key] === 'string' ? query[key] : '';
const tariffs = (db: DatabaseSync) => rows<Tariff>(db, 'SELECT * FROM tariffs ORDER BY price');
const services = (db: DatabaseSync, org: string) => rows<Service & { tariff_name: string; kind: string }>(db,
  'SELECT s.*, t.name AS tariff_name,t.kind FROM services s JOIN tariffs t ON t.id=s.tariff AND EXISTS (SELECT 1 FROM contracts c WHERE c.id=s.contract AND c.org=s.org) WHERE s.org=? ORDER BY s.status,s.id', org);
const requests = (db: DatabaseSync, org: string) => rows<RequestRow>(db,'SELECT * FROM requests WHERE org=? ORDER BY updated DESC,id',org);
const noticeList = (db: DatabaseSync, user: User) => rows<Notice>(db, `SELECT n.*,r.notice IS NOT NULL AS seen FROM notices n
  LEFT JOIN notice_reads r ON r.notice=n.id AND r.user=? WHERE n.org=? ORDER BY n.at DESC,n.id`,user.id,user.org);
const terminal = ['done','granted','rejected','cancelled'];
const links = {
  tariff: (id: string) => url('tariffs',id),
  service: (id: string) => url('services',id),
  contract: (id: string) => url('documents/contracts',id),
  invoice: (id: string) => url('billing',id),
  request: (id: string) => url('requests',id),
  file: (id: string) => url('documents',id),
};
const requestBadge = (row: RequestRow) => <Badge tone={['done','granted'].includes(row.status) ? 'green' : row.status === 'rejected' ? 'red' : 'blue'}>
  {row.status === 'review' && accessType(row.type) ? 'На проверке' : requestLabels[row.status]}
</Badge>;
const serviceBadge = (row: Service) => <Badge tone={row.status === 'active' ? 'green' : row.status === 'paused' ? 'amber' : 'neutral'}>{serviceLabels[row.status]}</Badge>;
const fileLink = (id: string) => <a className="button secondary" href={url('api/document',id)}>Скачать файл</a>;

function Dashboard({ db,user,canWrite }: Screen) {
  const active = services(db,user.org).filter((item) => item.status === 'active');
  const bills = (invoices(db,user.org) as unknown as Invoice[]).filter((item) => item.remaining);
  const open = requests(db,user.org).filter((item) => !terminal.includes(item.status));
  const nearest = bills.find((item) => !item.overdue) ?? bills[0];
  const overdue = bills.reduce((sum, item) => sum + (item.overdue ? item.remaining : 0), 0);
  const total = bills.reduce((sum, item) => sum + item.remaining, 0);
  const notices = noticeList(db,user);
  const maintenance = notices.find((item) => item.title === 'Плановые работы');
  return <>
    <Heading title="Обзор" text="Услуги, заявки и расчёты вашей организации." action={canWrite && <ButtonLink href="/tariffs">Заказать сервер</ButtonLink>}/>
    <div className="welcome">
      <div><p>Организация</p><h2>{user.organization}</h2><Link href="/profile">Открыть профиль</Link></div>
      <div className="rack" aria-hidden="true"><i/><i/><i/><i/></div>
    </div>
    <div className="metrics">
      <Link href="/services?status=active"><span>Активные услуги</span><strong>{active.length}</strong><small>К списку услуг</small></Link>
      <Link href="/billing"><span>К оплате</span><strong>{money(total)}</strong><small className={overdue ? 'warning-text' : ''}>Просрочено {money(overdue)}</small></Link>
      <Link href={nearest ? links.invoice(nearest.id) : '/billing'}><span>Ближайший срок оплаты</span><strong>{date(nearest?.due ?? null)}</strong><small>{nearest ? nearest.id : 'Нет открытых счетов'}</small></Link>
      <Link href="/requests?status=open"><span>Открытые заявки</span><strong>{open.length}</strong><small>К списку заявок</small></Link>
    </div>
    {maintenance && <div className="maintenance"><strong>{maintenance.title}</strong><span>{maintenance.body}</span></div>}
    <div className="dashboard-panels">
      <Panel title="Активные услуги" action={<Link href="/services">Все услуги</Link>}>
        <Table headers={['Услуга','Тариф','Статус']} rows={active.map((item) => [<Link href={links.service(item.id)}>{item.name}</Link>,item.tariff_name,serviceBadge(item)])}/>
      </Panel>
      <Panel title="Последние заявки" action={<Link href="/requests">Все заявки</Link>}>
        <div className="summary-list">{open.slice(0,4).map((item) =>
          <div key={item.id}><Link href={links.request(item.id)}>{requestTypes[item.type]}<small>{item.id}</small></Link>{requestBadge(item)}</div>,
        )}{!open.length && <p className="empty">Открытых заявок нет.</p>}</div>
      </Panel>
    </div>
  </>;
}

function Tariffs(screen: Screen) {
  const { db,id,canWrite } = screen;
  const options = tariffs(db);
  if (id) {
    const selected = options.find((item) => item.id === id);
    if (!selected) notFound();
    return <>
      <Heading title={selected.name} text={selected.kind} back={['/tariffs','Тарифы']}
        action={canWrite && <ButtonLink href={'/requests/new?tariff='+selected.id}>Оставить заявку</ButtonLink>}/>
      <Panel title="Конфигурация"><Fields fields={[
        ['Процессор',selected.cpu],['Оперативная память',selected.ram],['Диск',selected.disk],
        ['Дополнительные услуги',selected.extras],['Цена за месяц',money(selected.price)],
      ]}/></Panel>
    </>;
  }
  return <>
    <Heading title="Тарифы" text="Сравните ресурсы VPS/VDS и выделенных серверов."
      action={canWrite && <ButtonLink href="/requests/new" secondary>Запросить подбор</ButtonLink>}/>
    <div className="tariff-grid">{options.map((item) => <Panel key={item.id}>
      <span className="eyebrow">{item.kind}</span><h2><Link href={links.tariff(item.id)}>{item.name}</Link></h2>
      <p className="price">{money(item.price)} <small>в месяц</small></p>
      <Fields fields={[[ 'Процессор',item.cpu ],[ 'Память',item.ram ],[ 'Диск',item.disk ],[ 'Опции',item.extras ]]}/>
      {canWrite && <ButtonLink href={'/requests/new?tariff='+item.id}>Выбрать тариф</ButtonLink>}
    </Panel>)}</div>
  </>;
}

function Services(screen: Screen) {
  const { db,user,id,query,canWrite } = screen;
  if (id) {
    const item = own<Service>(screen,'services',id);
    own<Contract>(screen,'contracts',item.contract);
    const tariff = record<Tariff>(db,'SELECT * FROM tariffs WHERE id=?',item.tariff);
    if (!tariff) notFound();
    const related = requests(db,user.org).filter((row) => row.service === id);
    const changes = canWrite ? serviceActions(item.status) as (keyof typeof requestTypes)[] : [];
    return <>
      <Heading title={item.name} text={item.id+' · '+tariff.kind} back={['/services','Услуги']} action={serviceBadge(item)}/>
      <Panel title="Параметры услуги"><Fields fields={[
        ['Тариф',<Link href={links.tariff(tariff.id)}>{tariff.name}</Link>],
        ['Договор',<Link href={links.contract(item.contract)}>{item.contract}</Link>],
        ['Подключение',date(item.since)],['Окончание аренды',date(item.until)],
        ['Процессор',tariff.cpu],['Оперативная память',tariff.ram],['Диск',tariff.disk],
        ['Адрес подключения',item.address],['Обновление данных',time(item.updated)+' мск'],
        ...(tariff.kind === 'Выделенный' ? [['Оборудование',tariff.extras] as [string,string]] : []),
      ]}/></Panel>
      {changes.length > 0 && <Panel title="Действия с услугой"><div className="actions">{changes.map((type) =>
        <ButtonLink key={type} href={'/requests/new?type='+type+'&service='+encodeURIComponent(id)} secondary>{requestTypes[type]}</ButtonLink>,
      )}</div></Panel>}
      <Panel title="Заявки по услуге"><RequestTable items={related}/></Panel>
    </>;
  }
  const kind = q(query,'kind'), status = q(query,'status');
  const items = services(db,user.org).filter((item) => (!kind || item.kind === kind) && (!status || item.status === status));
  return <>
    <Heading title="Услуги" text="Виртуальные и выделенные серверы вашей организации." action={canWrite && <ButtonLink href="/tariffs">Заказать сервер</ButtonLink>}/>
    <Panel title="Серверы">
      <form className="filters" action="/services">
        <label>Тип<select name="kind" defaultValue={kind}><option value="">Все типы</option><option>VPS/VDS</option><option>Выделенный</option></select></label>
        <label>Статус<select name="status" defaultValue={status}><option value="">Все статусы</option>
          {Object.entries(serviceLabels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <button className="button secondary">Применить</button>
      </form>
      <Table headers={['Услуга','Тип','Тариф','Статус','До']} rows={items.map((item) => [
        <Link href={links.service(item.id)}>{item.name}</Link>,item.kind,item.tariff_name,serviceBadge(item),date(item.until),
      ])}/>
    </Panel>
  </>;
}

function RequestTable({ items }: { items: RequestRow[] }) {
  return <Table headers={['Номер','Тип заявки','Статус','Обновлено']} rows={items.map((row) => [
    <Link href={links.request(row.id)}>{row.id}</Link>,requestTypes[row.type],requestBadge(row),time(row.updated),
  ])}/>;
}

function Requests(screen: Screen) {
  const { db,user,id,canWrite,query } = screen;
  if (id === 'new') {
    if (!canWrite) throw new PortalError('Подавать заявки может представитель организации.',403);
    const type = (q(query,'type') || 'rental') as keyof typeof requestTypes;
    if (!Object.hasOwn(requestTypes,type)) notFound();
    const service = type !== 'rental' ? own<Service>(screen,'services',q(query,'service')) : undefined;
    const options = tariffs(db).filter((item) => type !== 'plan' || item.id !== service?.tariff);
    const selected = q(query,'tariff');
    const existing = service && accessType(type) && requests(db,user.org).find((row) =>
      row.service === service.id && row.type === type && !terminal.includes(row.status),
    );
    return <>
      <Heading title={requestTypes[type]} back={service ? [links.service(service.id),service.name] : ['/tariffs','Тарифы']}/>
      <Panel title={existing ? 'Открытая заявка' : 'Данные заявки'}>{existing ?
        <p>На эту услугу уже подана заявка <Link href={links.request(existing.id)}>{existing.id}</Link>.</p> :
        <ActionForm action="request" label="Отправить заявку" name="type" value={type}>
          {service && <input type="hidden" name="service" value={service.id}/>}
          {(type === 'rental' || type === 'plan') && <label>Тариф<select name="tariff" defaultValue={selected} required={type === 'plan'}>
            <option value="">{type === 'rental' ? 'Подберите конфигурацию' : 'Выберите тариф'}</option>
            {options.map((item) => <option key={item.id} value={item.id}>{item.name} · {money(item.price)}/мес.</option>)}
          </select></label>}
          {!accessType(type) && <label>Желаемая дата<input type="date" name="desired" min={moscowDate()}/></label>}
          <label>{type === 'rental' ? 'Требования к серверу или комментарий' : 'Комментарий'}<textarea name="details" maxLength={3000} rows={4}/></label>
        </ActionForm>}</Panel>
    </>;
  }
  if (id) {
    const item = own<RequestRow>(screen,'requests',id);
    const service = item.service && own<Service>(screen,'services',item.service);
    const tariff = item.tariff && record<Tariff>(db,'SELECT * FROM tariffs WHERE id=?',item.tariff);
    const history = rows<{ status: keyof typeof requestLabels; at: string; note: string }>(db,
      'SELECT status,at,note FROM history WHERE request=? ORDER BY id DESC',id);
    const next = item.status === 'payment' ? 'Оплатите выставленный счёт' :
      item.status === 'granted' ? 'Откройте инструкцию ниже' : item.effective && item.status === 'work' ?
        'Дождитесь согласованной даты' : terminal.includes(item.status) ? 'Действий не требуется' : 'Дождитесь обработки заявки';
    return <>
      <Heading title={requestTypes[item.type]} text={item.id} back={['/requests','Заявки']} action={requestBadge(item)}/>
      <Panel title="Детали заявки"><Fields fields={[
        ['Услуга',service ? <Link href={links.service(service.id)}>{service.name}</Link> : null],
        ['Тариф',tariff ? <Link href={links.tariff(tariff.id)}>{tariff.name}</Link> : null],
        ['Следующее действие',item.status === 'payment' ? <Link href="/billing">{next}</Link> : next],
        ['Желаемая дата',date(item.desired)],['Согласованная дата',date(item.effective)],['Обновлено',time(item.updated)+' мск'],
        ['Комментарий',item.details || null],
      ]}/></Panel>
      {item.status === 'granted' && item.instruction && <Panel title="Инструкция по подключению"><p>{item.instruction}</p></Panel>}
      <Panel title="История заявки"><Table headers={['Дата и время','Статус','Событие']} rows={history.map((event) =>
        [time(event.at),event.status === 'review' && accessType(item.type) ? 'На проверке' : requestLabels[event.status],event.note],
      )}/></Panel>
    </>;
  }
  const allRequests = requests(db,user.org);
  const items = q(query,'status') === 'open' ? allRequests.filter((row) => !terminal.includes(row.status)) : allRequests;
  return <>
    <Heading title="Заявки" text="Аренда, изменение услуг и доступ к серверам." action={canWrite && <ButtonLink href="/tariffs">Новая заявка</ButtonLink>}/>
    <Panel title={items === allRequests ? 'Все заявки' : 'Открытые заявки'}
      action={<Link href={items === allRequests ? '/requests?status=open' : '/requests'}>{items === allRequests ? 'Только открытые' : 'Показать все'}</Link>}>
      <RequestTable items={items}/>
    </Panel>
  </>;
}

function Documents(screen: Screen, contractId?: string) {
  const { db,user,id,query } = screen;
  const documents = rows<DocumentRow>(db,'SELECT id,contract,invoice,type,name,issued FROM documents WHERE org=? ORDER BY issued DESC,id',user.org);
  if (contractId) {
    const contract = own<Contract>(screen,'contracts',contractId);
    return <>
      <Heading title={'Договор '+contract.id} back={['/documents','Договоры и документы']}/>
      <Panel title="Условия договора"><Fields fields={[
        ['Дата начала',date(contract.since)],['Дата окончания',date(contract.until)],['Условия оплаты',contract.terms],
        ['Услуги',<div className="inline-links">{services(db,user.org).filter((item) => item.contract === contract.id).map((item) =>
          <Link key={item.id} href={links.service(item.id)}>{item.name}</Link>,
        )}</div>],
      ]}/></Panel>
      <Panel title="Документы по договору"><DocumentTable items={documents.filter((item) => item.contract === contract.id)}/></Panel>
    </>;
  }
  if (id) {
    const item = own<DocumentRow>(screen,'documents',id);
    own<Contract>(screen,'contracts',item.contract);
    if (item.invoice) own<Invoice>(screen,'invoices',item.invoice);
    return <>
      <Heading title={item.name} back={['/documents','Договоры и документы']} action={fileLink(id)}/>
      <Panel title="Данные документа"><Fields fields={[
        ['Тип',documentLabels[item.type]],['Дата',date(item.issued)],['Договор',<Link href={links.contract(item.contract)}>{item.contract}</Link>],
        ['Счёт',item.invoice ? <Link href={links.invoice(item.invoice)}>{item.invoice}</Link> : null],
      ]}/></Panel>
    </>;
  }
  const contracts = rows<Contract>(db,'SELECT * FROM contracts WHERE org=? ORDER BY id',user.org);
  const type = q(query,'type'), from = q(query,'from'), to = q(query,'to');
  return <>
    <Heading title="Договоры и документы"/>
    <Panel title="Договоры"><Table headers={['Номер','Начало','Окончание','Условия оплаты']} rows={contracts.map((item) =>
      [<Link href={links.contract(item.id)}>{item.id}</Link>,date(item.since),date(item.until),item.terms],
    )}/></Panel>
    <Panel title="Документы">
      <form className="filters" action="/documents">
        <label>Тип<select name="type" defaultValue={type}><option value="">Все типы</option>
          {Object.entries(documentLabels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>С даты<input name="from" type="date" defaultValue={from}/></label>
        <label>По дату<input name="to" type="date" defaultValue={to}/></label>
        <button className="button secondary">Применить</button>
      </form>
      <DocumentTable items={documents.filter((item) => (!type || item.type===type) && (!from || item.issued>=from) && (!to || item.issued<=to))}/>
    </Panel>
  </>;
}

function DocumentTable({ items }: { items: DocumentRow[] }) {
  return <Table headers={['Документ','Тип','Дата','Файл']} rows={items.map((item) => [
    <Link href={links.file(item.id)}>{item.name}</Link>,documentLabels[item.type],date(item.issued),fileLink(item.id),
  ])}/>;
}

function Billing(screen: Screen) {
  const { db,user,id } = screen;
  const items = invoices(db,user.org) as unknown as Invoice[];
  const badge = (item: Invoice) => <div className="inline-links"><Badge tone={item.label === 'Оплачен' ? 'green' : 'neutral'}>{item.label}</Badge>
    {item.overdue && <Badge tone="red">Просрочен</Badge>}</div>;
  if (id) {
    const item = items.find((row) => row.id === id);
    if (!item) notFound();
    own<Contract>(screen,'contracts',item.contract);
    const file = record<{ id: string }>(db,'SELECT id FROM documents WHERE org=? AND contract=? AND invoice=?',user.org,item.contract,id);
    const paid = rows<{ amount: number; at: string }>(db, 'SELECT amount,at FROM payments WHERE invoice=? ORDER BY at,id', id);
    return <>
      <Heading title={'Счёт '+item.id} back={['/billing','Счета и платежи']} action={file && fileLink(file.id)}/>
      <Panel title="Расчёты"><Fields fields={[
        ['Статус',badge(item)],['Договор',<Link href={links.contract(item.contract)}>{item.contract}</Link>],
        ['Выставлен',date(item.issued)],['Срок оплаты',date(item.due)],['Сумма счёта',money(item.amount)],
        ['Оплачено',money(item.paid)],['Остаток к оплате',money(item.remaining)],['Просрочка',money(item.overdue ? item.remaining : 0)],
      ]}/></Panel>
      <Panel title="История поступлений"><Table headers={['Дата','Сумма']} rows={paid.map((payment) => [date(payment.at),money(payment.amount)])}/></Panel>
    </>;
  }
  return <>
    <Heading title="Счета и платежи" text="Сроки оплаты, поступления и задолженность."/>
    <Panel title="Счета"><Table headers={['Счёт','Срок оплаты','Сумма','К оплате','Статус']} rows={items.map((item) => [
      <Link href={links.invoice(item.id)}>{item.id}</Link>,date(item.due),money(item.amount),money(item.remaining),badge(item),
    ])}/></Panel>
  </>;
}

function Support(screen: Screen) {
  const { db,user,id,canWrite } = screen;
  if (id === 'new') {
    if (!canWrite) throw new PortalError('Создавать обращения может представитель организации.',403);
    return <>
      <Heading title="Новое обращение" back={['/support','Поддержка']}/>
      <Panel title="Опишите ваш вопрос"><ActionForm action="ticket" label="Отправить обращение">
        <label>Тема<input name="title" maxLength={160} required/></label>
        <label>Услуга<select name="service"><option value="">Общий вопрос</option>
          {services(db,user.org).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Сообщение<textarea name="body" maxLength={3000} rows={5} required/></label>
      </ActionForm></Panel>
    </>;
  }
  if (id) {
    const item = own<Ticket>(screen,'tickets',id);
    const service = item.service && own<Service>(screen,'services',item.service);
    const messages = rows<{ id: number; author: string; at: string; body: string }>(db,'SELECT * FROM messages WHERE ticket=? ORDER BY id',id);
    return <>
      <Heading title={item.title} text={item.id} back={['/support','Поддержка']} action={<Badge tone={item.status === 'waiting' ? 'amber' : 'blue'}>{ticketLabels[item.status]}</Badge>}/>
      <Panel title="Переписка">
        {service && <p className="muted">Услуга · <Link href={links.service(service.id)}>{service.name}</Link></p>}
        <div className="messages">{messages.map((entry) => <article key={entry.id}>
          <header><strong>{entry.author}</strong><time>{time(entry.at)} мск</time></header><p>{entry.body}</p>
        </article>)}</div>
        {item.result && <p className="feedback">Результат обращения · {item.result}</p>}
        {canWrite && item.status !== 'closed' && <ActionForm action="reply" label="Отправить ответ" name="id" value={item.id}>
          <label>Ваш ответ<textarea name="body" rows={3} maxLength={3000} required/></label>
        </ActionForm>}
      </Panel>
    </>;
  }
  const items = rows<Ticket>(db,'SELECT * FROM tickets WHERE org=? ORDER BY updated DESC,id DESC',user.org);
  return <>
    <Heading title="Поддержка" text="Обращения вашей организации." action={canWrite && <ButtonLink href="/support/new">Новое обращение</ButtonLink>}/>
    <Panel title="Обращения"><Table headers={['Обращение','Номер','Статус','Обновлено']} rows={items.map((item) => [
      <Link href={url('support',item.id)}>{item.title}</Link>,item.id,
      <Badge tone={item.status === 'waiting' ? 'amber' : 'blue'}>{ticketLabels[item.status]}</Badge>,time(item.updated),
    ])}/></Panel>
  </>;
}

function Notices({ items }: { items: Notice[] }) {
  return <>
    <Heading title="Уведомления"/>
    <Panel title="События">{items.length ? <div className="notice-list">{items.map((item) => <article key={item.id}>
      <div><h3>{item.title} {!item.seen && <Badge tone="blue">Новое</Badge>}</h3><p>{item.body}</p><small>{time(item.at)} мск</small></div>
      <div className="actions">
        {item.href !== '/notices' && (item.seen ? <ButtonLink href={item.href} secondary>Открыть</ButtonLink> :
          <ActionForm action="notice" label="Открыть" name="id" value={item.id} compact secondary><input type="hidden" name="open" value="1"/></ActionForm>
        )}
        {!item.seen && <ActionForm action="notice" label="Отметить прочитанным" name="id" value={item.id} compact secondary/>}
      </div>
    </article>)}</div> : <p className="empty">Уведомлений пока нет.</p>}</Panel>
  </>;
}

function Profile({ user }: Screen) {
  return <>
    <Heading title="Профиль" action={<ActionForm action="logout" label="Выйти" compact secondary/>}/>
    <Panel title="Учётная запись"><Fields fields={[
      ['Организация',user.organization],['Имя',user.name],['Электронная почта',user.email],['Роль',roleName(user)],
    ]}/></Panel>
  </>;
}

export default async function Page({ params, searchParams }: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<Query>;
}) {
  const segments = (await params).path ?? [];
  const [section = '',id,subId,...rest] = segments.map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      notFound();
    }
  });
  const query = await searchParams;
  const db = connect();
  try {
    if (section === 'login' || section === 'reset') {
      if (subId || (section === 'login' && id)) notFound();
      return <Auth key={section+'/'+(id || '')} section={section} recovery={id} changed={q(query,'changed')==='1'}/>;
    }
    const user = session(db,(await cookies()).get('vpk_session')?.value) as User | undefined;
    if (!user) redirect('/login');
    if (rest.length || (subId && !(section === 'documents' && id === 'contracts'))) notFound();
    refreshOrganization(db,user.org);
    const screen = { db,user,id,query,canWrite: user.role === 'representative' };
    const notices = noticeList(db,user);
    const integration = record<{ stale: number; updated: string }>(db,'SELECT stale,updated FROM integration WHERE id=1');
    let content;
    try {
      switch (section) {
        case '': content = Dashboard(screen); break;
        case 'tariffs': content = Tariffs(screen); break;
        case 'services': content = Services(screen); break;
        case 'requests': content = Requests(screen); break;
        case 'documents': content = Documents(screen,subId); break;
        case 'billing': content = Billing(screen); break;
        case 'support': content = Support(screen); break;
        case 'notices': if (id) notFound(); content = <Notices items={notices}/>; break;
        case 'profile': if (id) notFound(); content = Profile(screen); break;
        default: notFound();
      }
    } catch (error) {
      if (!(error instanceof PortalError)) throw error;
      if (error.status === 404) notFound();
      content = <Heading title="Действие недоступно" text={error.message}/>;
    }
    return <Shell user={user} section={section} unread={notices.filter((item) => !item.seen).length}>
      {integration?.stale === 1 && <div className="maintenance" role="status"><strong>Данные могут быть устаревшими</strong>
        <span>Последнее подтверждённое обновление {time(integration.updated)} мск</span></div>}
      {content}
    </Shell>;
  } finally {
    db.close();
  }
}
