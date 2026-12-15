import { createHash, randomBytes } from 'node:crypto';
import { buildClient } from './client-upgrade.mjs';
import { captionId, claimId } from './release-id.mjs';
import { applyCaptions } from './captions.mjs';

const edition = 'caption-v1';
const fingerprint = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// Resolve the subject from both ends of the specific link and the old
// bilingual label. Do not infer status from surname, layout or notes.
export function prepareUpdate(source, current, match=captionId, claim=claimId) {
  const {app,captions} = buildClient(source);
  const pairs=[];
  for (const row of captions) {
    for (const [a,b,kind] of current.links) {
      if (!['partner','former'].includes(kind) || (a!==row[0] && b!==row[0])) continue;
      const relative=a===row[0]?b:a;
      if (fingerprint([...row,relative])===match) pairs.push({row,relative});
    }
  }
  if(pairs.length!==1) throw Error('Expected exactly one matching relationship');
  const [{row,relative}]=pairs;
  const [subject,lt,en]=row;
  const person=current.people.find(p=>p.id===subject);
  const former=person.facts.find(f=>fingerprint([subject,relative,f[1],f[2]])===claim);
  if(!lt.endsWith(' partneris?') || !en.endsWith(' partner?')) throw Error('Unexpected caption');
  row[1]='Buvęs '+lt.slice(0,-' partneris?'.length)+' vyras';
  row[2]=en.slice(0,-' partner?'.length)+' ex-husband';
  const patch={captions,union:{
    subject,relative,priorClaim:former?.[1],
    priorSuffix:' Ryšys tikėtinas. Santuokos įrašo nėra.',
    confirmation:'Šeimos patvirtinimas, 2026-12-15.',
    recorded:'išsiskyr|išsituok|santuoka nutraukta|buvęs .{0,60}vyras|divorc|ex-husband',
    fact:row[1]+'. Santuoka nutraukta.'
  }};
  const data=applyCaptions(current,patch);
  if(!data.links.some(([a,b,type])=>type==='former'&&[a,b].includes(subject)&&[a,b].includes(relative)) ||
      !data.people.find(p=>p.id===subject)?.caption) throw Error('Incomplete correction');
  return {data,app};
}

export async function putVersion(vault,current,data,label,release) {
  const rev=current.data.at(-1).rev+1;
  const row={rev,label,saved:Date.now(),path:'versions/'+randomBytes(20).toString('hex')};
  if(release.clientPath)Object.assign(row,{clientPath:release.clientPath,edition:release.edition});
  if(!await vault.write(row.path,data))return null;
  if(!await vault.write('index',[...current.data,row],current.generation))return null;
  return row;
}

// Run once in the existing private storage boundary. Only publish the new
// client and snapshot together. A concurrent write wins and we read again.
export async function installCaptions(vault,prepare=prepareUpdate) {
  for(let attempt=0;attempt<3;attempt++) {
    const index=await vault.read('index');
    if(index?.data.at(-1)?.clientPath) return;
    const seed=(await vault.read('original'))?.data;
    if(!seed) return; // A new installation has no tree to migrate.
    const current=index || {generation:'0',data:seed.versions.map(({data,...info})=>info)};
    const prior=current.data.at(-1);
    const snapshot=prior.path ? (await vault.read(prior.path)).data : seed.versions[prior.rev].data;
    const {data,app}=prepare(seed.app,snapshot);
    const clientPath='clients/'+randomBytes(20).toString('hex');
    if(!await vault.write(clientPath,{app}) || (await vault.read(clientPath))?.data?.app!==app)
      throw Error('Client verification failed');
    const row=await putVersion(vault,current,data,'Tekstas po vardu ir ryšių patikslinimas',{clientPath,edition});
    if(!row) continue;
    const saved=(await vault.read('index')).data[row.rev];
    if(saved?.clientPath!==clientPath || saved.edition!==edition ||
      JSON.stringify((await vault.read(saved.path)).data)!==JSON.stringify(data))
      throw Error('Revision verification failed');
    return;
  }
  throw Error('Concurrent changes during upgrade');
}
