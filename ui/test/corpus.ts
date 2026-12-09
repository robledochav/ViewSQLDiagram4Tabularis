import {readFileSync, readdirSync} from 'fs';
import {parseView} from '../src/model';
const dir = process.argv[2];
let ok = 0, bad = 0;
for (const f of readdirSync(dir).sort()) {
  const dialect = f.split('.')[1] as any;
  try { const m: any = parseView(readFileSync(`${dir}/${f}`, 'utf8'), dialect);
    const q = m.kind === 'set' ? m.parts[0] : m;
    console.log('OK  ', f, m.kind, m.kind==='set'? m.operators.join('/') : '', 'sources=' + q.sources.map((s:any)=>s.alias+':'+s.kind).join(','), 'outs=' + q.outputs.map((o:any)=>o.name).join('|'));
    ok++;
  } catch (e: any) { console.log('FAIL', f, String(e.message).slice(0, 200)); bad++; }
}
console.log(ok, 'ok', bad, 'failed');
