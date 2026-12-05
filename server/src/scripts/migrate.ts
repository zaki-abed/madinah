/** تنفيذ الـ migrations الجديدة على قاعدة التطوير:  npm run db:migrate */
import { devDbUrls } from '../env.js';
import { runMigrations } from '../migrations.js';

const applied = await runMigrations(devDbUrls().owner, console.log);
console.log(applied.length ? `Applied ${applied.length} migration${applied.length === 1 ? '' : 's'}.` : 'Nothing new: the database is up to date.');
