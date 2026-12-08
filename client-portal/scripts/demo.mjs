import { connect, migrate, seed } from '../lib/portal.mjs';
import { simulate } from '../lib/events.mjs';

const [command, event, ...args] = process.argv.slice(2);
const db = connect();
try {
  if (command === 'migrate') {
    migrate(db);
    console.log('Миграции применены.');
  } else if (command === 'seed') {
    seed(db);
    console.log('Демонстрационные данные готовы.');
  } else {
    console.log(simulate(db, event, command, args) ? 'Событие принято.' : 'Событие уже обработано.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
