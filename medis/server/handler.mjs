import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { validTree, validSave } from './validate.mjs';

import { putVersion } from './upgrade.mjs';

const derive = promisify(scrypt);
const migrationPage = readFileSync(new URL('import.html', import.meta.url));
const digest = readFileSync(new URL('import.sha256', import.meta.url), 'utf8').trim();
const lifetime = 8 * 3600 * 1000;
const site = 'https://ignasz.uk';

async function read(req, max) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    if ((size += part.length) > max) throw new RangeError();
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export function handler(vault, key, expectedHash = digest) {
  // Rate limits are per instance. The service runs at most two instances.
  const attempts = new Map();
  let interval = 0, total = 0, pending = 0, cached;
  const signature = v => createHmac('sha256', key).update('session-v1:' + v).digest('hex');
  const issue = () => {
    const claim = (Date.now()+lifetime) + '.' + randomBytes(20).toString('hex');
    return claim + '.' + signature(claim);
  };
  function allowed(auth) {
    const m = /^Bearer (\d{13})\.([a-f0-9]{40})\.([a-f0-9]{64})$/.exec(auth);
    if (!m || Number(m[1]) <= Date.now()) return false;
    return timingSafeEqual(Buffer.from(m[3]), Buffer.from(signature(m[1]+'.'+m[2])));
  }
  async function start() {
    if (!cached) cached = (await vault.read('original'))?.data;
    return cached;
  }
  async function index(seed) {
    const current = await vault.read('index');
    return current || { generation:'0', data:seed.versions.map(({data,...info})=>info) };
  }
  async function snapshot(seed, row) {
    if (!row) return null;
    const data = row.path ? (await vault.read(row.path)).data : seed.versions[row.rev].data;
    return { rev:row.rev, data };
  }

  let client;
  async function software(seed,row) {
    if(!row.clientPath)return seed.app;
    if(client?.path!==row.clientPath){
      const readback=await vault.read(row.clientPath);
      if(!readback?.data?.app)throw new Error('Missing client');
      client={path:row.clientPath,app:readback.data.app};
    }
    return client.app;
  }
  return async function serve(req,res) {
    const {method, headers:h} = req;
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    res.setHeader('Vary','Origin, Accept-Encoding');
    function send(status,value={},type='application/json') {
      res.statusCode=status;
      res.setHeader('Content-Type',type+'; charset=utf-8');
      let body=Buffer.isBuffer(value)?value:Buffer.from(type==='application/json'?JSON.stringify(value):value);
      if(body.length>2048 && /\bgzip\b/.test(h['accept-encoding']||'')){
        body=gzipSync(body); res.setHeader('Content-Encoding','gzip');
      }
      res.end(body);
    }
    try {
      const url = new URL(req.url,'https://localhost');
      const path = url.pathname;
      if (path==='/health' && method==='GET') return send(200,{ok:true});
      // The operator must supply the exact high-entropy file pinned to
      // this deployment. Verification happens before decompression or use.
      if (path==='/initialise') {
        if(await start())return send(410);
        // Native multipart navigation can send Origin: null when the
        // source document uses no-referrer. Keep the header on this form
        // for same-origin submissions only. Reject cross-site navigation.
        if (method==='GET') {
          res.setHeader('Referrer-Policy','same-origin');
          return send(200,migrationPage,'text/html');
        }
        const sameSite = h.origin === 'https://'+h.host ||
          (h.origin === 'https://medis-dot-poemgenerator-492211.nw.r.appspot.com' &&
           h['sec-fetch-site'] === 'same-origin');
        if (method!=='POST' || !sameSite || (h['sec-fetch-site'] && h['sec-fetch-site']!=='same-origin'))
          return send(403,'This import requires the original same-site form.','text/plain');
        if(!h['content-type']?.startsWith('multipart/form-data;'))return send(415);
        const form=await new Response(await read(req,4000000),{headers:{'content-type':h['content-type']}}).formData();
        const file=form.get('package');
        if(!(file instanceof File))return send(400);
        const bytes=Buffer.from(await file.arrayBuffer());
        if(createHash('sha256').update(bytes).digest('hex')!==expectedHash)return send(403,'Unrecognised import file.','text/plain');
        const doc=JSON.parse(bytes);
        if(!doc.versions.length || !doc.versions.every((v,i)=>v.rev===i && validTree(v.data)))return send(422);
        if(!await vault.write('original',doc))return send(409);
        const check=await start();
        if(JSON.stringify(check)!==bytes.toString())return send(503);
        const {people,links}=check.versions.at(-1).data;
        return send(201,'Import verified. '+people.length+' profiles, '+links.length+' links, '+check.versions.length+' versions.','text/plain');
      }
      if(h.origin!==site)return send(403);
      res.setHeader('Access-Control-Allow-Origin',site);
      if(method==='OPTIONS'){
        res.setHeader('Access-Control-Allow-Methods','GET, POST');
        res.setHeader('Access-Control-Allow-Headers','authorization, content-type, x-tree-change, x-tree-edition');
        res.setHeader('Access-Control-Max-Age','600');
        return send(204);
      }
      if(path==='/login' && method==='POST'){
        if(!h['content-type']?.startsWith('application/json'))return send(415);
        const now=Date.now();
        if(now-interval>=60000){interval=now;total=0;attempts.clear();}
        const ip=h['x-appengine-user-ip']||req.socket.remoteAddress;
        if((attempts.get(ip)||0)>=6 || total>=60 || pending>=2){
          res.setHeader('Retry-After','60');return send(429);
        }
        attempts.set(ip,(attempts.get(ip)||0)+1);total++;
        const {phrase}=JSON.parse(await read(req,1024));
        if(typeof phrase!=='string'||!phrase.trim())return send(401);
        const seed=await start();
        if(!seed)return send(503);
        if(pending>=2)return send(429);
        pending++;
        try {
          const guess=await derive(phrase.normalize('NFC').trim(),seed.salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});
          if(!timingSafeEqual(guess,Buffer.from(seed.verifier,'hex')))return send(401);
        } finally {pending--;}
        attempts.delete(ip);
        const current=await index(seed);
        return send(200,{token:issue(),expiresIn:lifetime,app:await software(seed,current.data.at(-1)),tree:await snapshot(seed,current.data.at(-1))});
      }
      if(!allowed(h.authorization))return send(401);
      if(path!=='/api/tree')return send(404);
      const seed=await start();
      const current=await index(seed);
      if(method==='GET'){
        if(url.searchParams.has('history')){
          const rows=current.data.length>61?[current.data[0],...current.data.slice(-60)]:current.data.slice();
          return send(200,rows.reverse().map(({rev,label,saved})=>({rev,label,saved})));
        }
        const q=url.searchParams.get('rev');
        if(q!==null&&!/^\d{1,10}$/.test(q))return send(400);
        const data=await snapshot(seed,q===null?current.data.at(-1):current.data[Number(q)]);
        return data?send(200,data):send(404);
      }
      if(method!=='POST' || h['x-tree-change']!=='save' ||
         !h['content-type']?.startsWith('application/json'))return send(403);
      const body=JSON.parse(await read(req,1450000));
      if(!validSave(body))return send(400);
      if(body.rev!==current.data.at(-1).rev)return send(409);
      // Immutable snapshots plus a generation-conditional index ensure that
      // overlapping edits cannot silently overwrite another family's changes.
      const previous=current.data.at(-1);
      if(previous.edition && h['x-tree-edition']!==previous.edition)return send(401);
      const saved=await putVersion(vault,current,body.data,body.label,previous);
      return saved?send(200,{rev:saved.rev}):send(409);
    } catch(e) {
      if(e instanceof SyntaxError)return send(400);
      if(e instanceof RangeError)return send(413);
      // Request bodies, object values and credentials never go to logs.
      return send(503);
    }
  };
}
