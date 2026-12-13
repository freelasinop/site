// freelaSinop – notificações no celular (Web Push).
//  GET  /api/push         -> { chave } chave pública VAPID (o servidor cria o par na 1ª vez e guarda em app_segredos)
//  POST /api/push { id }  -> manda o push de uma notificação ainda não enviada (chamado pelo banco via pg_net).
//     Não precisa de segredo: só envia avisos que existem e ainda não foram enviados, para os aparelhos do dono.
import { json, erro, lerJson, sbSelect, sbInsert, sbUpdate, sbDelete, uuidValido } from './_lib.js';
import { gerarVapid, enviarPush } from './_webpush.js';

async function vapid() {
  let [l] = await sbSelect('app_segredos', 'chave=eq.vapid&select=valor');
  if (!l) {
    await sbInsert('app_segredos', { chave: 'vapid', valor: gerarVapid() }, { ignorarDuplicado: true });
    [l] = await sbSelect('app_segredos', 'chave=eq.vapid&select=valor');
  }
  return l.valor;
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') return json(res, 200, { chave: (await vapid()).publicKey });
    if (req.method !== 'POST') return erro(res, 405, 'Método não permitido.');
    const { id } = await lerJson(req);
    if (!uuidValido(id)) return erro(res, 400, 'Aviso inválido.');
    const [n] = await sbSelect('notificacoes', `id=eq.${id}&push_enviado=eq.false&select=id,usuario_id,titulo,texto,link,tipo`);
    if (!n) return json(res, 200, { ok: true, enviados: 0 });
    await sbUpdate('notificacoes', `id=eq.${id}`, { push_enviado: true });
    const inscs = await sbSelect('push_inscricoes', `usuario_id=eq.${n.usuario_id}&select=id,endpoint,p256dh,auth`);
    const chaves = await vapid();
    const msg = { titulo: n.titulo, texto: n.texto || '', link: '/app.html' + (n.link || ''), tag: n.tipo };
    let enviados = 0;
    for (const i of inscs) {
      try {
        const st = await enviarPush(i, msg, chaves);
        if (st === 404 || st === 410) await sbDelete('push_inscricoes', `id=eq.${i.id}`);
        else if (st >= 200 && st < 300) enviados++;
        else console.error('push recusado', st, new URL(i.endpoint).host);
      } catch (e) { console.error('push falhou', e.message); }
    }
    return json(res, 200, { ok: true, enviados });
  } catch (e) {
    console.error(e);
    console.error('api/push', e);
    return erro(res, 500, 'Não foi possível enviar o aviso agora.');
  }
}
