import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

// URL pública de uma foto do bucket "fotos" (ou null).
export function fotoUrl(path) {
  if (!path) return null;
  if (/^(https?:|data:|blob:)/.test(path)) return path;
  const { data } = sb.storage.from('fotos').getPublicUrl(path);
  return data?.publicUrl || null;
}

// Envia um arquivo para o bucket e devolve o caminho "<uid>/<timestamp>-<nome>".
export async function upload(bucket, file) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Faça login para enviar arquivos.');
  const nome = String(file.name || 'arquivo').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-60);
  const path = `${user.id}/${Date.now()}-${nome}`;
  const { error } = await sb.storage.from(bucket).upload(path, file, { upsert: false, contentType: file.type || undefined });
  if (error) throw new Error('Não foi possível enviar o arquivo: ' + error.message);
  return path;
}

// Chama uma função do banco; devolve data ou lança Error com a mensagem do banco.
export async function rpc(nome, params = {}) {
  const { data, error } = await sb.rpc(nome, params);
  if (error) throw new Error(error.message || 'Erro ao falar com o servidor.');
  return data;
}
