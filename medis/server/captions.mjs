import { validTree } from './validate.mjs';

// The private update contains only captions, a targeted correction, and
// client software. Apply it to the latest tree. Never replace the records
// with an export prepared before another editor's changes.
export function applyCaptions(current, patch) {
  const data=structuredClone(current);
  const people=new Map(data.people.map(p=>[p.id,p]));
  const u=patch.union;
  const person=people.get(u.subject);
  const edge=data.links.find(([a,b,k])=>
    ['partner','former'].includes(k) && ((a===u.subject && b===u.relative) || (b===u.subject && a===u.relative)));
  if(!person || !edge)throw new Error('Relationship changed');
  for(const [id,lt,en] of patch.captions) {
    const p=people.get(id);
    if(p && p.caption===undefined && (id===u.subject || !(p.born||p.died))){
      p.caption=lt;
      p.captionEn=en;
    }
  }
  if(['unknown','likely','guess'].includes(person.level))person.level='family';
  edge[2]='former';
  edge[3]='family';
  const previous=edge[4].endsWith(u.priorSuffix)?edge[4].slice(0,-u.priorSuffix.length):edge[4];
  const source=[previous,u.confirmation].filter(Boolean).join(' ');
  edge[4]=source.length<=4000?source:previous;
  // Replace only the original speculation. Keep custom notes and references.
  const former=person.facts.find(f=>f[1]===u.priorClaim);
  const recorded=person.facts.find(f=>f!==former && new RegExp(u.recorded,'iu').test(f[1]));
  if(recorded){
    if(former)person.facts=person.facts.filter(f=>f!==former);
    if(recorded[0]!=='doc')recorded[0]='family';
  }else if(former){
    former[0]='family';former[1]=u.fact;
    const cited=[former[2],u.confirmation].filter(Boolean).join(' ');
    if(cited.length<=4000)former[2]=cited;
  }else{
    person.facts.push(['family',u.fact,u.confirmation]);
  }
  if(!validTree(data) || data.people.length!==current.people.length || data.links.length!==current.links.length)
    throw new Error('Invalid update');
  return data;
}
