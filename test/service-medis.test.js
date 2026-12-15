import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes, scryptSync, createHash } from 'node:crypto';
import { once } from 'node:events';
import { handler } from '../medis/server/handler.mjs';
import { vault } from '../medis/server/vault.mjs';

test('locked import, private reads and writes, history and simultaneous saves',async t=>{
  const key=randomBytes(32), rows=new Map();
  const memory={
    async get(p){return rows.get(p);},
    async put(p,value,gen){
      if((rows.get(p)?.generation||'0')!==gen)return false;
      rows.set(p,{value,generation:String(Number(gen)+1)});
      return true;
    }
  };
  const v=vault(memory,key);
  const phrase='temporary-'+randomBytes(16).toString('hex')+'-ė';
  const salt=randomBytes(20).toString('hex');
  const verifier=scryptSync(phrase,salt,32,{N:32768,r:8,p:1,maxmem:67108864}).toString('hex');
  const data={people:[{name:'Private fixture',id:'p',branch:'other',born:'',died:'',level:'unknown',place:'',facts:[]}],links:[]};
  const pkg=JSON.stringify({versions:[{data,rev:0,label:'Initial',saved:0}],app:'test',salt,verifier});
  const hash=createHash('sha256').update(pkg).digest('hex');
  const server=createServer(handler(v,key,hash)).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const host='127.0.0.1:'+server.address().port;
  const call=(path,options={})=>fetch('http://'+host+path,options);
  const origin='https://ignasz.uk';
  const headers={origin,'content-type':'application/json'};
  const login=p=>call('/login',{method:'POST',headers,body:JSON.stringify({phrase:p})});
  const upload=(body,source='https://'+host)=>{
    const form=new FormData();
    form.set('package',new Blob([body]),'import.bundle');
    return call('/initialise',{method:'POST',headers:{origin:source,'sec-fetch-site':source==='https://'+host?'same-origin':'cross-site'},body:form});
  };
  const page=await call('/initialise');
  assert.equal(page.status,200);
  assert.equal(page.headers.get('referrer-policy'),'same-origin');
  assert.equal((await upload(pkg,'https://example.org')).status,403);
  assert.equal((await upload(pkg,'null')).status,403);
  assert.equal((await upload('wrong')).status,403);
  assert.equal((await upload(pkg)).status,201);
  assert.equal((await upload(pkg)).status,410);
  assert.equal((await call('/initialise')).status,410);
  assert.equal((await call('/login',{method:'OPTIONS',headers})).status,204);
  assert.equal((await login('wrong')).status,401);
  for(const path of ['/api/tree','/api/tree?history=1','/api/tree?rev=0','/portable.js']){
    const r=await call(path,{headers});
    assert.equal(r.status,401);
    assert.deepEqual(await r.json(),{});
  }
  assert.equal((await call('/api/tree',{method:'POST',headers})).status,401);
  const first=await (await login(phrase.normalize('NFD'))).json();
  const second=await (await login(phrase)).json();
  assert.deepEqual(first.tree,{rev:0,data});
  assert.notEqual(first.token,second.token);
  const auth=session=>({...headers,authorization:'Bearer '+session.token,'x-tree-change':'save'});
  assert.equal((await call('/api/tree',{headers:{...auth(first),origin:'https://example.org'}})).status,403);
  const save=(session,payload)=>call('/api/tree',{method:'POST',headers:auth(session),body:JSON.stringify(payload)});
  const changed=structuredClone(data);
  changed.people[0].place='Test town';
  assert.equal((await save(first,{rev:0,label:'Invalid',data:{}})).status,400);
  const race=await Promise.all([first,second].map(s=>save(s,{rev:0,label:'Change',data:changed})));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const read=path=>call('/api/tree'+path,{headers:auth(second)}).then(r=>r.json());
  assert.deepEqual(await read(''),{rev:1,data:changed});
  assert.deepEqual(await read('?rev=0'),{rev:0,data});
  assert.deepEqual((await read('?history=1')).map(r=>r.rev),[1,0]);
  assert.equal((await save(second,{rev:1,label:'Revert',data})).status,200);
  assert.deepEqual(await read(''),{rev:2,data});
  for(const r of rows.values())assert.ok(!r.value.includes('Private fixture'));
  const bytes=rows.get('original').value;
  bytes[10]^=4;
  await assert.rejects(v.read('original'));
  for(let i=0;i<6;i++) assert.equal((await login('wrong')).status,401);
  assert.equal((await login('wrong')).status,429);
});
