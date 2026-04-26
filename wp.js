const https = require('https');
const http  = require('http');

const CORS = {
  'Access-Control-Allow-Origin' : '*',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type,x-wp-site',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
};

// ✅ إصلاح SSL: agent مخصص يتجاهل أخطاء الشهادة
const httpsAgent = new https.Agent({ rejectUnauthorized: false });

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS')
    return { statusCode: 204, headers: CORS, body: '' };

  const h    = event.headers || {};
  // ✅ Netlify يحوّل الـ headers إلى lowercase دائماً
  const site = (h['x-wp-site'] || process.env.WP_URL || '').replace(/\/+$/, '');

  if (!site) return {
    statusCode: 400,
    headers: { ...CORS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ error: 'x-wp-site header missing' }),
  };

  // ✅ تنظيف المسار
  const rawPath = (event.rawPath || event.path || '')
    .replace(/^\/.netlify\/functions\/wp/, '') || '/';

  const qs     = event.rawQueryString ? '?' + event.rawQueryString : '';
  const target = site + rawPath + qs;

  // ✅ بناء headers الطلب
  const reqH = {
    'Accept'    : 'application/json',
    'User-Agent': 'Mozilla/5.0 NetlifyProxy/1.0',
  };

  try { reqH['Host'] = new URL(site).hostname; } catch(e){}

  const auth = h['authorization'];
  if (auth) reqH['Authorization'] = auth;

  const ct = h['content-type'] || 'application/json';
  reqH['Content-Type'] = ct;

  const bodyStr = event.body
    ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body)
    : null;
  if (bodyStr) reqH['Content-Length'] = String(Buffer.byteLength(bodyStr));

  return new Promise((resolve) => {
    try {
      const u   = new URL(target);
      const lib = u.protocol === 'https:' ? https : http;

      const reqOpts = {
        hostname : u.hostname,
        port     : u.port || (u.protocol === 'https:' ? 443 : 80),
        path     : u.pathname + u.search,
        method   : event.httpMethod,
        headers  : reqH,
        timeout  : 28000,
        agent    : u.protocol === 'https:' ? httpsAgent : undefined,
      };

      const req = lib.request(reqOpts, (res) => {
        const buf = [];
        res.on('data', c => buf.push(c));
        res.on('end', () => {
          const body = Buffer.concat(buf).toString();
          const ct2  = res.headers['content-type'] || 'application/json';
          const out  = { ...CORS, 'Content-Type': ct2 };
          if (res.headers['x-wp-total'])      out['x-wp-total']      = res.headers['x-wp-total'];
          if (res.headers['x-wp-totalpages']) out['x-wp-totalpages'] = res.headers['x-wp-totalpages'];
          if (res.headers['x-wp-nonce'])      out['x-wp-nonce']      = res.headers['x-wp-nonce'];
          resolve({ statusCode: res.statusCode, headers: out, body });
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({ statusCode:504, headers:{...CORS,'Content-Type':'application/json'}, body:JSON.stringify({error:'timeout',target}) });
      });
      req.on('error', (e) => {
        resolve({ statusCode:502, headers:{...CORS,'Content-Type':'application/json'}, body:JSON.stringify({error:e.message,code:e.code,target}) });
      });

      if (bodyStr) req.write(bodyStr);
      req.end();

    } catch (e) {
      resolve({ statusCode:500, headers:{...CORS,'Content-Type':'application/json'}, body:JSON.stringify({error:e.message,target}) });
    }
  });
};
