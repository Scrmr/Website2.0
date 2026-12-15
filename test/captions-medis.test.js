import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { installCaptions, prepareUpdate } from '../medis/server/upgrade.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { handler } from '../medis/server/handler.mjs';
import { applyCaptions } from '../medis/server/captions.mjs';
import { validTree } from '../medis/server/validate.mjs';
import { vault } from '../medis/server/vault.mjs';

const person=id=>({id,name:id,level:'likely',branch:'other',born:'',died:'',place:'',facts:[]});
const initial={
  people:[{...person('a'),facts:[['likely','Old hypothesis','Archive']]},person('b'),person('c')],
  links:[['b','a','partner','likely','Archive. Unclear.'],['b','c','parent','family','Family']]
};
const update={
  edition:'caption-v1',app:'new test app',label:'Test update',
  captions:[['a','New caption','Translation'],['b','Second','Second']],
  union:{subject:'a',relative:'b',priorClaim:'Old hypothesis',priorSuffix:' Unclear.',
    recorded:'divorc',confirmation:'Family',fact:'Divorced'}
};
test('supports editable captions and prior unions without changing unrelated records',()=>{
  const next=applyCaptions(initial,update);
  assert.equal(next.people[0].caption,'New caption');
  assert.equal(next.people[0].captionEn,'Translation');
  assert.equal(next.people[0].facts[0][1],'Divorced');
  assert.equal(next.people[0].facts[0][2],'Archive Family');
  assert.equal(initial.links[0][2],'partner');
  assert.deepEqual(next.links,[['b','a','former','family','Archive. Family'],initial.links[1]]);
  assert.deepEqual(next.people[2],initial.people[2]);
  assert.ok(validTree(next));
  next.people[0].hideCaption=true;
  assert.ok(validTree(next));
  next.people[0].caption='a'.repeat(65);
  assert.equal(validTree(next),false);
  next.people[0].caption='ok';
  next.links.push(['a','b','partner','family','']);
  assert.equal(validTree(next),false);
  assert.throws(()=>applyCaptions({...initial,links:[]},update));
});
test('one-time service update keeps late edits, old snapshots and the new software after more saves',async t=>{
  const secret=randomBytes(32),blobs=new Map();
  const store=vault({
    async get(id){return blobs.get(id);},
    async put(id,value,old){
      if((blobs.get(id)?.generation||'0')!==old)return false;
      blobs.set(id,{value,generation:String(Number(old)+1)});return true;
    }
  },secret);
  const userEdit=structuredClone(initial);
  userEdit.people[0].facts[0][1]='Divorced, custom family note';
  userEdit.people[2].name='Kept';
  const phrase=randomBytes(14).toString('hex');
  const salt='sample';
  const verifier=scryptSync(phrase,salt,32,{N:32768,r:8,p:1,maxmem:67108864}).toString('hex');
  await store.write('original',{salt,verifier,app:'old',versions:[{rev:0,label:'base',saved:0,data:initial}]});
  await store.write('latest',userEdit);
  await store.write('index',[{rev:0,label:'base',saved:0},{rev:1,label:'other',saved:1,path:'latest'}]);
  let builds=0;
  const prepare=(source,latest)=>{
    builds++;
    assert.equal(source,'old');
    assert.deepEqual(latest,userEdit);
    return {app:update.app,data:applyCaptions(latest,update)};
  };
  await installCaptions(store,prepare);
  await installCaptions(store,prepare);
  assert.equal(builds,1);
  assert.equal((await store.read('index')).data.length,3);
  const srv=createServer(handler(store,secret)).listen(0,'127.0.0.1');
  await once(srv,'listening');
  t.after(()=>{srv.closeAllConnections();srv.close()});
  const host='127.0.0.1:'+srv.address().port;
  const call=(path,options)=>fetch('http://'+host+path,options);
  assert.equal((await call('/caption-update')).status,403);
  assert.equal((await call('/initialise')).status,410);
  const headers={origin:'https://ignasz.uk','content-type':'application/json'};
  assert.equal((await call('/api/tree',{headers})).status,401);
  const login=async()=>await (await call('/login',{method:'POST',headers,body:JSON.stringify({phrase})})).json();
  const {app,tree,token}=await login();
  assert.equal(app,update.app);
  assert.equal(tree.rev,2);
  assert.equal(tree.data.people[2].name,'Kept');
  assert.equal(tree.data.people[0].facts.length,1);
  assert.equal(tree.data.people[0].facts[0][1],'Divorced, custom family note');
  const auth={...headers,authorization:'Bearer '+token,'x-tree-change':'save'};
  const previous=await(await call('/api/tree?rev=1',{headers:auth})).json();
  assert.deepEqual(previous.data,userEdit);
  tree.data.people[0].caption='Later caption';
  const save=()=>call('/api/tree',{headers:auth,method:'POST',body:JSON.stringify({...tree,label:'Test'})});
  assert.equal((await save()).status,401);
  auth['x-tree-edition']='caption-v1';
  assert.equal((await save()).status,200);
  assert.equal((await save()).status,409);
  const again=await login();
  assert.equal(again.app,update.app);
  assert.equal(again.tree.data.people[0].caption,'Later caption');
});

test('unknown clients and failed upgrades leave live storage intact',async()=>{
  assert.throws(()=>prepareUpdate('unrecognised client',initial),/caption table/);
  const seed={app:'unknown',versions:[{rev:0,data:initial}]};
  let writes=0;
  const store={
    async read(path){ if(path==='original')return {data:seed}; },
    async write(){writes++;return true;}
  };
  await assert.rejects(installCaptions(store),/caption table/);
  assert.equal(writes,0);
});

test('retry upgrades the winning concurrent edit and never publishes stale data',async()=>{
  const seed={app:'old',versions:[{rev:0,data:initial}]};
  const late=structuredClone(initial);
  late.people[2].place='New place';
  const values=new Map([['original',seed],['late',late]]);
  let generation='0';
  const store={
    async read(path){
      if(values.has(path))return {generation,data:values.get(path)};
    },
    async write(path,data,expected='0'){
      if(path==='index'){
        if(generation==='0'){
          generation='1';
          values.set('index',[{rev:0},{rev:1,path:'late'}]);
          return false;
        }
        assert.equal(expected,generation);
        generation='2';
      }
      values.set(path,data);
      return true;
    }
  };
  await installCaptions(store,(_,latest)=>({app:'updated',data:applyCaptions(latest,update)}));
  const rows=values.get('index');
  assert.equal(rows.length,3);
  assert.equal(values.get(rows[2].path).people[2].place,'New place');
  assert.equal(values.get(rows[2].clientPath).app,'updated');
  assert.equal(values.get(rows[1].path),late);
});
