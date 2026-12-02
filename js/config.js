// Configuração lida do servidor (variáveis de ambiente do Vercel: SUPABASE_URL e SUPABASE_ANON_KEY).
// Assim nenhuma chave fica escrita no código.
let cfg = { url: '', anonKey: '' };
try {
  const r = await fetch('/api/config', { cache: 'no-store' });
  if (r.ok) cfg = await r.json();
} catch (e) { console.error('Falha ao carregar /api/config', e); }
export const SUPABASE_URL = cfg.url;
export const SUPABASE_ANON_KEY = cfg.anonKey;
