// Servidor de pruebas: sirve la interfaz y reenvía /__k40/* al conector local (como hace la app).
import http from 'node:http';
import {readFileSync, existsSync} from 'node:fs';
import {join, extname, normalize, dirname} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'renderer');
const port = Number(process.argv[2] || 5177);
const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png'};
const token = () => { try { return JSON.parse(readFileSync(join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'LZStudioTools', 'K40', 'pairing.json'), 'utf8')).token; } catch { return ''; } };
http.createServer((req, res) => {
  if (req.url.startsWith('/__k40/')) {
    const route = req.url.slice(6); const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const r = http.request({host: '127.0.0.1', port: 17840, path: route, method: req.method, headers: {Host: '127.0.0.1:17840', Origin: 'https://www.lzstudiotools.com', Authorization: 'Bearer ' + token(), ...(body.length ? {'Content-Type': 'application/json', 'Content-Length': body.length} : {})}}, (up) => {
        const out = []; up.on('data', (c) => out.push(c)); up.on('end', () => { let data = {}; try { data = JSON.parse(Buffer.concat(out).toString() || '{}'); } catch {} res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ok: up.statusCode < 300, status: up.statusCode, data})); });
      });
      r.on('error', () => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ok: false, status: 0, offline: true, data: {error: 'El conector no está iniciado.'}})); });
      if (body.length) r.write(body); r.end();
    });
    return;
  }
  const file = normalize(join(root, decodeURIComponent(req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0])));
  if (!file.startsWith(root) || !existsSync(file)) { res.statusCode = 404; return res.end('no'); }
  res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
}).listen(port, () => console.log('dev en http://127.0.0.1:' + port));
