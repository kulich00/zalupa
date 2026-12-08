CREATE TABLE organizations (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE users (
  id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('representative','viewer'))
);
CREATE TABLE sessions (token TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE resets (token TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE tariffs (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, cpu TEXT NOT NULL, ram TEXT NOT NULL,
  disk TEXT NOT NULL, extras TEXT NOT NULL, price INTEGER NOT NULL
);
CREATE TABLE contracts (
  id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), terms TEXT NOT NULL,
  since TEXT NOT NULL, until TEXT NOT NULL
);
CREATE TABLE services (
  id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), tariff TEXT NOT NULL REFERENCES tariffs(id),
  contract TEXT NOT NULL REFERENCES contracts(id), name TEXT NOT NULL, status TEXT NOT NULL,
  since TEXT, until TEXT NOT NULL, address TEXT, updated TEXT NOT NULL
);
CREATE TABLE requests (
  id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), type TEXT NOT NULL, status TEXT NOT NULL,
  service TEXT REFERENCES services(id), tariff TEXT REFERENCES tariffs(id), details TEXT NOT NULL DEFAULT '',
  desired TEXT, effective TEXT, instruction TEXT, updated TEXT NOT NULL
);
CREATE UNIQUE INDEX one_open_access ON requests(service,type)
  WHERE type IN ('access','restore') AND status IN ('received','review');
CREATE TABLE history (
  id INTEGER PRIMARY KEY, request TEXT NOT NULL REFERENCES requests(id), status TEXT NOT NULL,
  note TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE invoices (
  id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), contract TEXT NOT NULL REFERENCES contracts(id),
  amount INTEGER NOT NULL CHECK(amount > 0), issued TEXT NOT NULL, due TEXT NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE payments (id TEXT PRIMARY KEY, invoice TEXT NOT NULL REFERENCES invoices(id), amount INTEGER NOT NULL CHECK(amount > 0), at TEXT NOT NULL);
CREATE TABLE documents (
  id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), contract TEXT NOT NULL REFERENCES contracts(id),
  invoice TEXT REFERENCES invoices(id), type TEXT NOT NULL, name TEXT NOT NULL, issued TEXT NOT NULL, body TEXT NOT NULL
);
CREATE TABLE tickets (
  id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), service TEXT REFERENCES services(id),
  title TEXT NOT NULL, status TEXT NOT NULL, result TEXT, updated TEXT NOT NULL
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY, ticket TEXT NOT NULL REFERENCES tickets(id), author TEXT NOT NULL,
  body TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE notices (
  id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), title TEXT NOT NULL, body TEXT NOT NULL,
  href TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE notice_reads (user TEXT NOT NULL REFERENCES users(id), notice TEXT NOT NULL REFERENCES notices(id), PRIMARY KEY(user,notice));
CREATE TABLE audit (id INTEGER PRIMARY KEY, user TEXT NOT NULL, action TEXT NOT NULL, object TEXT NOT NULL, result TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE submission_keys (org TEXT NOT NULL, operation TEXT NOT NULL, key TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(org,operation,key));
CREATE TABLE events (id TEXT PRIMARY KEY, at TEXT NOT NULL);
CREATE TABLE integration (id INTEGER PRIMARY KEY CHECK(id=1), stale INTEGER NOT NULL, updated TEXT NOT NULL);
