import {readFileSync} from 'fs';
import {parseView} from '../src/model';
const [file, dialect] = process.argv.slice(2);
const m: any = parseView(readFileSync(file,'utf8'), dialect as any);
const show = (m: any, ind = '') => {
  if (m.kind === 'set') { console.log(ind+'SET', m.operators); m.parts.forEach((p: any) => show(p, ind+'  ')); return; }
  for (const c of m.ctes) { console.log(ind+'CTE', c.name); show(c.model, ind+'    '); }
  for (const s of m.sources) {
    console.log(ind+`${s.joinType} ${s.kind} ${s.schema??''}.${s.name} AS ${s.alias} cols=[${s.columns}] filters=${JSON.stringify(s.filters.map((f:any)=>f.text))}`);
    if (s.inner) show(s.inner, ind+'    ');
  }
  for (const e of m.edges) console.log(ind+`  edge ${e.from} -> ${e.to} ${e.joinType}: ${e.conditions.join(' AND ')}`);
  for (const o of m.outputs) console.log(ind+`  out ${o.name} <= ${o.sources.map((r:any)=>r.alias+'.'+r.column).join(',')}`);
  console.log(ind+'where', m.where, 'group', m.groupBy, 'having', m.having, 'order', m.orderBy, 'limit', m.limit, 'distinct', m.distinct);
};
show(m);
