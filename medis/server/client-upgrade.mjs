// Build the new UI in the tree service. The previous client contains
// private names, so neither that client nor its captions belong in Git.
import { Script } from 'node:vm';

function treeSubtitle(person, t) {
  if (person.hideCaption) return '';
  const original = legacyDate(person,t);
  return t(person.caption?.trim(), person.captionEn?.trim()) ||
    person.caption?.trim() || person.captionEn?.trim() || original || person.place.split(',')[0];
}

function captionFields(person, change, t, jsx, jsxs) {
  const hide = !!person.hideCaption;
  const automatic = treeSubtitle({...person, caption:'', captionEn:'', hideCaption:false},t);
  const en = t(false,true);
  const primary = en ? 'captionEn' : 'caption';
  const other = en ? 'caption' : 'captionEn';
  const input = (key, label) => jsxs('label', {children:[label, jsx('input', {
    type:'text', value:person[key]||'', maxLength:64, disabled:hide,
    placeholder:person[key===primary?other:primary] || automatic || t('Trumpas aprašymas','Short description'),
    'aria-describedby':'subtitle-help', onChange:e=>change({[key]:e.target.value})
  })]});
  return jsxs('div',{className:'wide subtitle-editor',children:[
    input(primary,t('Tekstas po vardu','Text below the name')),
    jsx('small',{id:'subtitle-help',children:t(
      'Šis tekstas matomas medyje. Palikite abu laukus tuščius, kad būtų rodomos datos arba vietovė.',
      'This text appears on the tree. Leave both fields blank to show dates or a place.')}),
    jsxs('details',{open:person[other]?true:undefined,children:[
      jsx('summary',{children:t('Angliškas vertimas (nebūtina)','Lithuanian translation (optional)')}),
      input(other,t('Tekstas anglų kalba','Text in Lithuanian'))
    ]}),
    jsxs('label',{className:'subtitle-hide',children:[
      jsx('input',{type:'checkbox',checked:hide,onChange:e=>change({hideCaption:e.target.checked})}),
      t('Nerodyti teksto po vardu','Hide text below the name')
    ]})
  ]});
}

function saveSubtitles(next) {
  for (const key of ['caption','captionEn']) if (key in next) next[key]=next[key].trim();
  for (const key of ['caption','captionEn','hideCaption']) if (!next[key]) delete next[key];
}

const css = [
  '.subtitle-editor{display:grid;gap:6px;min-width:0;background:#f0f3ec;border-radius:12px;padding:12px 14px}',
  '.subtitle-editor small{color:var(--muted);line-height:1.4}',
  '.subtitle-editor summary{cursor:pointer;color:var(--brand);font-weight:550;font-size:.9rem;padding:10px 0}',
  '.editor .subtitle-hide{flex-direction:row;align-items:center;gap:10px;cursor:pointer;min-height:36px}',
  '.subtitle-hide input[type=checkbox]{width:20px;height:20px;min-width:20px;min-height:20px;padding:0;margin:0;accent-color:var(--brand);appearance:auto}',
  '.subtitle-editor input[type=text]{font-size:1rem;min-width:0}',
  '.bio .custom-subtitle{overflow-wrap:anywhere}',
  '.union.former{font:bold 17px/1 system-ui;color:#445f55;border:1px solid #a0b4aa}',
].join('\n');

export function buildClient(source) {
  let app=source;
  function replace(from,to,count=1) {
    if(app.split(from).length!==count+1) throw Error('Unrecognised client layout');
    app=app.replaceAll(from,()=>to);
  }
  // Only parse literal id:t("text","translation") entries from the old
  // render function. Never evaluate the old code or interpolate record data.
  const start='u?(0,b.jsx)("span",{className:"lifespan",children:u}):(0,b.jsx)("span",{className:"lifespan",children:{';
  const end='}[a.id]||a.place.split(",")[0]||""})';
  const raw=app.split(start)[1]?.split(end)[0];
  if (!raw || raw.length>2000) throw Error('Missing caption table');
  const captions=[];
  const row=/([a-zA-Z0-9_]+):e\(("(?:[^"\\]|\\.)*"),("(?:[^"\\]|\\.)*")\)(?:,|$)/gy;
  for(let pos=0;pos<raw.length;) {
    const entry=row.exec(raw);
    if(!entry) throw Error('Unknown caption entry');
    captions.push([entry[1],JSON.parse(entry[2]),JSON.parse(entry[3])]);
    pos=row.lastIndex;
  }
  replace(start+raw+end,'(0,b.jsx)("span",{className:"lifespan",children:treeSubtitle(a,e)})');
  const introduction='function X0({p:a,t:e,active:t}){let u=Ge(a,e)';
  const oldDate=app.split(introduction)[1]?.split(',i=a.name.split(" ")')[0];
  if (!oldDate || oldDate.length>180) throw Error('Unexpected card format');
  replace(introduction+oldDate+',i=a.name.split(" ")',
    ['function legacyDate(a,e){return Ge(a,e)'+oldDate+'}',treeSubtitle,captionFields,saveSubtitles].join('\n')+'\nfunction X0({p:a,t:e,active:t}){let i=a.name.split(" ")');
  replace('title:S.name+" "+Ge(S,u),"aria-label":[S.name,Ge(S,u),mt(S.level,u)]',
    'title:[S.name,treeSubtitle(S,u)].filter(Boolean).join(" · "),"aria-label":[S.name,treeSubtitle(S,u),mt(S.level,u)]');
  replace('(0,N.jsx)("h1",{children:a.name}),',
    '(0,N.jsx)("h1",{children:a.name}),!a.hideCaption&&(a.caption||a.captionEn)&&(0,N.jsx)("p",{className:"custom-subtitle",children:treeSubtitle(a,t)}),');
  replace('R("born",t(', 'captionFields(d,L,t,B.jsx,B.jsxs),R("born",t(');
  replace('if(!z.name){f(t(', 'saveSubtitles(z);if(!z.name){f(t(');
  replace('var vg="2026-12-14-checked"', 'var vg="caption-v1"');
  replace('let j=[c,d].sort().join("/")+"/"+g;', 'let j=[c,d].sort().join("/")+"/"+(g==="former"?"partner":g);');
  const option='(0,B.jsx)("option",{value:"sibling",';
  replace(option,'(0,B.jsx)("option",{value:"former",children:t("Buvę sutuoktiniai","Former spouses")}),'+option);
  const rel='I[2]==="partner"?t("Pora","Partner"):';
  replace(rel,rel+'I[2]==="former"?t("Buvę sutuoktiniai","Former spouses"):');
  // Keep historical pairs adjacent without inferring a parent or adding
  // a former partner to the single-parent ancestry heuristic.
  replace('V==="partner"&&h(Y,Z,!0)','(V==="partner"||V==="former")&&h(Y,Z,!0)');
  replace('h==="partner"&&','(h==="partner"||h==="former")&&',2);
  replace('+la.x+"V"+la.y,role:h,lv:H})}}let k=new Map',
    '+la.x+"V"+la.y,role:h,lv:H,m:h==="former"?{x:(_.x+la.x)/2,y:oa}:void 0})}}let k=new Map');
  replace('className:"union "+(ru(S.lv)?','className:"union "+(S.role==="former"?"former":ru(S.lv)?');
  replace('title:ru(S.lv)?','title:S.role==="former"?u("Buvę sutuoktiniai","Former spouses"):ru(S.lv)?');
  replace('children:(0,b.jsx)(ql,{size:14,fill:"currentColor"})',
    'children:S.role==="former"?"∕∕":(0,b.jsx)(ql,{size:14,fill:"currentColor"})');
  replace('Siluetai yra simboliniai.', 'Ženklas ∕∕ žymi buvusius sutuoktinius. Siluetai yra simboliniai.');
  replace('Silhouettes are symbolic.', 'The ∕∕ symbol marks former spouses. Silhouettes are symbolic.');
  replace('document.head.appendChild(aj);','aj.textContent+='+JSON.stringify(css)+';document.head.appendChild(aj);');
  // Check syntax without executing client code in the service.
  try { new Script(app); } catch { throw Error('Invalid updated client'); }
  return {app,captions};
}
