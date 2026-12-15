(() => {
  'use strict';
  const backend = 'https://medis-dot-poemgenerator-492211.nw.r.appspot.com';
  const byId = id => document.getElementById(id);
  const phrase = byId('phrase'), submit = byId('submit'), error = byId('error');
  const reveal = byId('reveal');
  const message = {
    denied:['Slaptažodis netinka. Patikrinkite lietuviškas raides.','That passphrase didn’t match. Check the Lithuanian letters.'],
    limit:['Per daug bandymų. Pabandykite po minutės.','Too many attempts. Try again in a minute.'],
    unavailable:['Medžio atverti nepavyko. Pabandykite dar kartą.','Could not open the tree. Please try again.'],
    wait:['Atveriama…','Opening…']
  };
  let lang='lt', status='';
  try { if (localStorage.getItem('gimine-lang')==='en') lang='en'; } catch {}
  function paint(state='') {
    status=state;
    document.documentElement.lang=lang;
    for (const el of document.querySelectorAll('[data-lt]')) el.textContent=el.dataset[lang];
    for (const el of document.querySelectorAll('[data-lt-label]')) el.setAttribute('aria-label',el.getAttribute('data-'+lang+'-label'));
    const n=Number(lang==='en');
    error.textContent=state && state!=='wait' ? message[state][n] : '';
    phrase.setAttribute('aria-invalid',String(state==='denied'));
    submit.disabled=state==='wait';
    if (submit.disabled) submit.querySelector('span').textContent=message.wait[n];
  }
  paint();
  byId('language').onclick=()=>{
    lang=lang==='lt'?'en':'lt';
    try { localStorage.setItem('gimine-lang',lang); } catch {}
    paint(status);
  };
  reveal.onclick=()=>{
    const show=phrase.type==='password';
    phrase.type=show?'text':'password';
    reveal.setAttribute('aria-pressed',String(show));
  };
  phrase.addEventListener('input',()=>{ if(status==='denied') paint(); });
  function lock() {
    document.body.replaceChildren();
    location.replace(location.origin+location.pathname);
  }
  // No stored credentials or bearer tokens. Only an open, unlocked tab
  // has the session, including on browsers that disable third-party cookies.
  function mount({token,expiresIn,app,tree}) {
    if(!token||!app||!tree?.data?.people?.length)throw Error();
    const expires=Date.now()+expiresIn;
    const check=()=>{if (Date.now()>=expires)lock();};
    const request=async (path,init={})=>{
      if(path==='/portable.js')return new Response(app);
      if(!/^\/api\/tree(?:\?|$)/.test(path))throw Error();
      check();
      const r=await fetch(backend+path,{...init,credentials:'omit',cache:'no-store',redirect:'error',
        headers:{...init.headers,Authorization:'Bearer '+token}});
      if(r.status===401)lock();
      return r;
    };
    window.medis=Object.freeze({request,initial:tree,lock});
    const script=document.createElement('script');
    const url=URL.createObjectURL(new Blob([app],{type:'text/javascript'}));
    script.src=url;
    script.onerror=()=>{ URL.revokeObjectURL(url);paint('unavailable'); };
    script.onload=()=>{
      URL.revokeObjectURL(url);
      byId('gate').remove();
      byId('lockStyle').remove();
      byId('root').hidden=false;
      setTimeout(lock,expiresIn);
      window.addEventListener('pageshow',e=>e.persisted?lock():check());
      document.addEventListener('visibilitychange',check);
    };
    document.head.append(script);
  }
  byId('form').onsubmit=async e=>{
    e.preventDefault();
    if(submit.disabled)return;
    paint('wait');
    try {
      const r=await fetch(backend+'/login',{method:'POST',credentials:'omit',cache:'no-store',
        redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({phrase:phrase.value})});
      if(r.status===401){paint('denied');phrase.focus();phrase.select();return;}
      if(r.status===429)return paint('limit');
      if(!r.ok)throw Error();
      phrase.value='';
      mount(await r.json());
    } catch {paint('unavailable');}
  };
})();
