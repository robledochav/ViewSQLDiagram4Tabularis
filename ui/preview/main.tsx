import {createRoot} from 'react-dom/client';
import {ViewDiagram} from '../src/Diagram';
import {parseView} from '../src/model';
import en from '../../locales/en.json';
const get = (o: any, k: string) => k.split('.').reduce((a, p) => a?.[p], o);
const t = (k: string, v: Record<string, unknown> = {}) => String(get(en, k) ?? k).replace(/{{(\w+)}}/g, (_, n) => String(v[n] ?? ''));
const files = import.meta.glob(['../samples/corpus/*.sql', '../samples/*.sql'], {query: '?raw', import: 'default', eager: true}) as Record<string, string>;
const q = new URLSearchParams(location.search);
const want = q.get('f') ?? 'v_bi365_fee2';
const key = Object.keys(files).find((k) => k.includes(want))!;
const dialect = (q.get('d') ?? want.split('.')[1] ?? 'mariadb') as any;
const model = parseView(files[key], dialect);
const details = {schema: 'dolibarr', definer: 'admin@%', security: 'DEFINER', checkOption: 'NONE', algorithm: 'UNDEFINED', materialized: false};
createRoot(document.getElementById('root')!).render(<ViewDiagram name={want} sql={files[key]} dialect={dialect} model={model} t={t} onCopy={() => {}} onClose={() => {}} title={`View diagram: ${want}`} details={details} loadColumns={async (tables) => { await new Promise((r) => setTimeout(r, 150)); return new Map(tables.map((tb) => [(tb.schema ? `${tb.schema}.${tb.name}` : tb.name).toLowerCase(), ['rowid', 'ref', 'fk_soc', 'datef', 'total_ht', 'total_ttc', 'paye', 'note_public', 'Mixed Case', 'fk_user_author', 'entity', 'tms', 'status', 'fk_statut'].map((name) => ({name, type: 'varchar(30)'}))])); }} onSave={async (n, b) => { document.body.setAttribute('data-saved', n + ':' + b.type + ':' + b.size); }} />);
const click = (txt: string) => ([...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === txt) as HTMLButtonElement)?.click();
if (q.get('tab')) setTimeout(() => {
  click('Edit');
  if (q.get('change')) setTimeout(() => {
    const sel = document.querySelectorAll('select')[0] as HTMLSelectElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    setter.call(sel, 'INNER JOIN'); sel.dispatchEvent(new Event('change', {bubbles: true}));
    if (q.get('show')) setTimeout(() => click('Show diagram'), 300);
  }, 300);
}, 500);
