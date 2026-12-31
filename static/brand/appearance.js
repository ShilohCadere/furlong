(()=>{
 const root=document.documentElement,key='furlong-appearance',media=matchMedia('(prefers-color-scheme: dark)');
 let mode='dark';try{mode=localStorage.getItem(key)||mode}catch{}
 if(!['dark','light','system'].includes(mode))mode='dark';
 const places=[[/kyoto|京都|gion/i,'kyoto','Kyoto · Japan'],[/amsterdam/i,'amsterdam','Amsterdam · Netherlands'],[/fuji|kawaguchiko/i,'fuji','Lake Kawaguchiko · Japan'],[/scotland|highlands|glencoe|edinburgh|fort william/i,'highlands','Scottish Highlands']];
 const match=x=>places.find(([pattern])=>pattern.test(x||''));
 function cover(el,value){let place=match(value);el.dataset.cover=place?.[1]||'none';if(el.matches('.new-trip-photo'))el.setAttribute('aria-label',place?.[2]||'Furlong destination cover');}
 function apply(){root.dataset.tone=mode==='system'?(media.matches?'dark':'light'):mode;document.querySelectorAll('.appearance-select').forEach(el=>el.value=mode)}
 function select(){const label=document.createElement('label');label.className='appearance-control';const input=document.createElement('select');input.className='appearance-select';input.setAttribute('aria-label','Appearance');for(const value of ['dark','light','system'])input.add(new Option(value[0].toUpperCase()+value.slice(1),value));input.value=mode;input.addEventListener('change',()=>{mode=input.value;try{localStorage.setItem(key,mode)}catch{}apply()});label.append(input);return label}
 function decorate(){
 const targets=document.querySelectorAll('.auth-entry,.app-layout .sidebar,#app .sidebar');
 targets.forEach(el=>{if(!el.querySelector('.appearance-control'))el.append(select())});
 document.querySelectorAll('[data-destination]').forEach(el=>cover(el,el.dataset.destination));
 const hero=document.querySelector('#app .topbar');
 if(hero)cover(hero,hero.querySelector('h1')?.textContent+' '+(hero.querySelector('.trip-route')?.textContent||'')+' '+(document.querySelector('.route-strip')?.textContent||''));
 }
 apply();media.addEventListener('change',apply);
 window.addEventListener('DOMContentLoaded',()=>{
 decorate();const app=document.getElementById('app');if(app)new MutationObserver(decorate).observe(app,{childList:true});
 const story=document.querySelector('.auth-story');
 if(story){let idx=0;const show=()=>{let p=places[idx];story.dataset.cover=p[1];document.getElementById('auth-destination').textContent=p[2]};show();if(!matchMedia('(prefers-reduced-motion: reduce)').matches){let interval=setInterval(()=>{if(!document.hidden){idx=(idx+1)%places.length;show()}},12000);window.addEventListener('pagehide',()=>clearInterval(interval),{once:true})}}
 const form=document.querySelector('.trip-form');if(form){const update=()=>cover(document.querySelector('.new-trip-photo'),form.elements.destination.value||form.elements['trip-name'].value);form.addEventListener('input',update);form.addEventListener('reset',()=>setTimeout(update));update()}
 })
})();
