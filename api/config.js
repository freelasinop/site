// Entrega ao navegador só as chaves PÚBLICAS do Supabase (URL e anon key).
export default function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).send(JSON.stringify({
    url: process.env.SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    // cobrança automática (Mercado Pago) ligada? Sem ela, só PIX manual e não há assinatura no cartão
    pagamentoAuto: !!process.env.MP_ACCESS_TOKEN,
    // chave PÚBLICA do Mercado Pago: abre os campos seguros do cartão dentro do site (sem conta no Mercado Pago)
    mpPublicKey: process.env.MP_ACCESS_TOKEN ? (process.env.MP_PUBLIC_KEY || '') : ''
  }));
}
