// Acesso ao Postgres local do harness E2E via psql (sem dependências npm).
import { spawn } from 'node:child_process';

export const PGPORT = process.env.E2E_PGPORT || '54339';
const PSQL = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', '/tmp', '-p', PGPORT, '-U', 'postgres', '-d', 'postgres'];

// Literal SQL seguro (standard_conforming_strings = on).
export const lit = v => v === null || v === undefined ? 'null' : "'" + String(v).replace(/\u0000/g, '').replace(/'/g, "''") + "'";

// Roda SQL como superusuário. Devolve o stdout (texto) ou lança Error com a mensagem do Postgres.
export function psql(sql) {
  return new Promise((ok, falha) => {
    const p = spawn('psql', PSQL, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    p.on('close', code => {
      if (code === 0) return ok(out.replace(/\n+$/, ''));
      const m = err.match(/ERROR:\s+(?:([0-9A-Z]{5}): )?([^\n]*)/);
      const e = new Error(m ? m[2] : (err || 'psql falhou'));
      if (m && m[1]) e.code = m[1];
      e.stderr = err;
      falha(e);
    });
    p.stdin.end(sql);
  });
}

// Uma linha JSON (ou null).
export async function q1(sql) {
  const out = await psql(sql);
  const linha = out.split('\n').filter(Boolean).pop();
  return linha === undefined || linha === '' ? null : JSON.parse(linha);
}
// Valor escalar como texto.
export async function val(sql) { const o = await psql(sql); return o.split('\n').pop(); }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Executa uma expressão como o usuário (role authenticated + auth.uid()), igual ao PostgREST.
export async function comoUsuario(uid, expr) {
  if (uid && !UUID.test(uid)) throw new Error('uid inválido');
  const sql = `\\set VERBOSITY verbose
begin;
set local role ${uid ? 'authenticated' : 'anon'};
set local request.jwt.claim.sub = ${lit(uid || '')};
select (${expr})::text;
commit;
`;
  const out = await psql(sql);
  const linha = out.split('\n').pop();
  return linha === '' ? null : linha;
}

// Assinaturas das funções públicas (para montar chamadas com parâmetros nomeados, como o PostgREST).
let FUNCS = null;
export async function funcoes() {
  if (FUNCS) return FUNCS;
  const rows = await q1(`select coalesce(jsonb_agg(jsonb_build_object('nome', p.proname, 'set', p.proretset,
      'ret', format_type(p.prorettype, null),
      'args', (select coalesce(jsonb_agg(jsonb_build_object('n', a.n, 't', format_type(a.t, null)) order by a.i), '[]')
               from unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]) with ordinality a(n, t, i)))), '[]')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`);
  FUNCS = {};
  for (const f of rows) (FUNCS[f.nome] ||= []).push(f);
  return FUNCS;
}

function valorSql(v, tipo) {
  if (v === null || v === undefined) return `null::${tipo}`;
  if (tipo === 'jsonb' || tipo === 'json') return `${lit(JSON.stringify(v))}::${tipo}`;
  if (tipo.endsWith('[]')) {
    if (!Array.isArray(v)) return `${lit(v)}::${tipo}`;
    return `(select coalesce(array_agg(x::${tipo.slice(0, -2)}), '{}'::${tipo}) from jsonb_array_elements_text(${lit(JSON.stringify(v))}::jsonb) x)`;
  }
  return `${lit(typeof v === 'object' ? JSON.stringify(v) : v)}::${tipo}`;
}

// Chamada RPC no formato do PostgREST: devolve {data} ou {error:{message, code}}.
export async function rpc(uid, nome, params = {}) {
  const fs = (await funcoes())[nome];
  const chaves = Object.keys(params || {});
  const f = fs && fs.find(f => chaves.every(k => f.args.some(a => a.n === k)));
  if (!f || nome.startsWith('_')) {
    return { error: { code: 'PGRST202', message: `Could not find the function public.${nome}(${chaves.join(', ')}) in the schema cache` }, status: 404 };
  }
  const args = chaves.map(k => { const a = f.args.find(a => a.n === k); return `${a.n} => ${valorSql(params[k], a.t)}`; }).join(', ');
  const chamada = `public.${nome}(${args})`;
  const expr = f.set
    ? `select coalesce(jsonb_agg(to_jsonb(r.v)), '[]'::jsonb) from ${chamada} as r(v)`
    : f.ret === 'void' ? `with _x as materialized (select ${chamada}) select 'null'::jsonb from _x`
    : `select to_jsonb(${chamada})`;
  try {
    const txt = await comoUsuario(uid, expr);
    return { data: txt == null ? null : JSON.parse(txt) };
  } catch (e) {
    return { error: { code: e.code || 'P0001', message: e.message, details: null, hint: null }, status: 400 };
  }
}
