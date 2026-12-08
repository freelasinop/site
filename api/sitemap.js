// GET /sitemap.xml (rewrite no vercel.json) – páginas fixas + página pública de cada profissional no ar.
import { sbRpc } from './_lib.js';

const BASE = 'https://www.freelasinop.com.br';
const FIXAS = [['/', 'weekly', '1.0'], ['/profissionais', 'daily', '0.9'], ['/fale-conosco', 'yearly', '0.3'], ['/legal/termos', 'yearly', '0.2'], ['/legal/privacidade', 'yearly', '0.2']];
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export default async function handler(req, res) {
  let slugs = [];
  try {
    const lista = await sbRpc('listar_profissionais', {});
    slugs = [...new Set((Array.isArray(lista) ? lista : []).map(p => p && p.slug).filter(Boolean))];
  } catch (e) { console.error('sitemap', e && e.message); }
  const urls = FIXAS.map(([c, f, p]) => `<url><loc>${BASE}${c}</loc><changefreq>${f}</changefreq><priority>${p}</priority></url>`)
    .concat(slugs.map(s => `<url><loc>${BASE}/p/${esc(encodeURIComponent(s))}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`));
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600');
  res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
}
