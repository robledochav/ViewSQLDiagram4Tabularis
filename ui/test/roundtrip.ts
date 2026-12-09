import {readFileSync, readdirSync} from 'fs';
import {Parser as M} from 'node-sql-parser/build/mariadb';
import {Parser as P} from 'node-sql-parser/build/postgresql';
import {parseView} from '../src/model';
import {unwrapJoinParens, stripCharsets, stripCasts, stripFilterBeforeOver} from '../src/normalize';
const files = [...readdirSync('samples/corpus').map(f=>'samples/corpus/'+f), 'samples/v_bi365_fee2.sql:mariadb', 'samples/pg_orders.sql:postgresql'];
for (const entry of files) {
  const [f, d0] = entry.split(':'); const dialect = (d0 ?? f.split('.')[1]) as any;
  const parser: any = dialect === 'postgresql' ? new P() : new M();
  const opt = {database: dialect === 'postgresql' ? 'PostgresQL' : 'MariaDB'};
  const sql = readFileSync(f, 'utf8').trim().replace(/;\s*$/, '');
  let base = unwrapJoinParens(sql);
  const tries = dialect==='postgresql' ? [base, stripFilterBeforeOver(base), stripCasts(stripFilterBeforeOver(base))] : [base, stripCharsets(base)];
  let ast: any = null; for (const t of tries) { try { ast = parser.astify(t, opt); break; } catch {} }
  try {
    const out = parser.sqlify(ast, opt);
    const a = JSON.stringify(strip(parseView(sql, dialect)));
    const b = JSON.stringify(strip(parseView(out, dialect)));
    console.log(a === b ? 'SAME' : 'DIFF', f);
    if (a !== b) { console.log('  ', out.slice(0, 400)); }
  } catch (e: any) { console.log('FAIL', f, e.message.slice(0, 200)); }
}
function strip(m: any): any { return JSON.parse(JSON.stringify(m, (k, v) => false ? undefined : v)); }
