/* Furlong's continuous workspace. All edits pass through the same durable queue. */
(async()=>{
'use strict';
const C=window.FurlongCore,P=window.FurlongPresentation,tid=Number(document.body.dataset.tripId),app=document.getElementById('app'),editor=document.getElementById('editor');
let bundle=null,S,U,sid,view='plan',settingsTab='trip',travelWhole=null,mapDay='',ideaSearch='',ideaType='',ideaCity='',ideaScope='trip',ideaFavorites=false,ideaList=false,taskBoard=false,ideaStatus='',planMapOpen=false,mapFocusKey='',mapOriginKey='',routeStopId='',routeFrame=0,routeJumpId='';
let compareBaseline='',comparePhone='',compareSection='overview',compareOnly=false;
let rates={rates:{USD:1},asOf:null},queue=[],undo=[],syncing=false,syncError='',db,saveChain=Promise.resolve(),flushTimer,activeReturn=null,mapInstance=null,editorTimer,offlineReady=false;
const planDisclosures=new Map();
function wireQuickPrice(form,prefix){
 const amount=form.elements[prefix+'amount'],basis=form.elements[prefix+'basis'],quantity=form.elements[prefix+'quantity'],units=form.elements[prefix+'units'],currency=form.elements[prefix+'currency'],preview=form.querySelector('[data-quote-total]');
 if(!amount||!basis||!preview)return;
 const refresh=()=>{
  const key=basis.value,needsQuantity=key!=='total',needsUnits=!['total','person'].includes(key);
  if(key==='person'&&units.value!=='1')units.value='1';
  quantity.closest('label').hidden=!needsQuantity;units.closest('label').hidden=!needsUnits;
  quantity.required=needsQuantity;units.required=needsUnits;
  quantity.closest('label').firstChild.nodeValue=key==='person'?'People':key==='room-night'?'Rooms':key==='vehicle-day'?'Vehicles':'Quantity';
  units.closest('label').firstChild.nodeValue=key==='room-night'?'Nights':key==='vehicle-day'?'Days':'Number of uses';
  amount.closest('label').firstChild.nodeValue=({'total':'Estimated group total (optional)','person':'Price per person (optional)','room-night':'Price per room per night (optional)','vehicle-day':'Price per vehicle per day (optional)','unit':'Price per unit (optional)'})[key];
  if(amount.value===''){preview.textContent='Price not added';return;}
  if((needsQuantity&&!quantity.checkValidity())||(needsUnits&&!units.checkValidity())){preview.textContent='Enter the quantities to calculate the group total.';return;}
  try{preview.textContent='Estimated group total: '+new Intl.NumberFormat(undefined,{style:'currency',currency:(currency.value||S.meta.currency).toUpperCase()}).format(C.quoteTotal({amount:amount.valueAsNumber,basis:key,quantity:quantity.valueAsNumber,units:key==='person'?1:units.valueAsNumber}));}catch(_){preview.textContent='Enter a three-letter currency.';}
 };
 if(form.refreshQuickPrice){form.removeEventListener('input',form.refreshQuickPrice);form.removeEventListener('change',form.refreshQuickPrice);}
 form.refreshQuickPrice=refresh;form.addEventListener('input',refresh);form.addEventListener('change',refresh);refresh();
}
let mapMarkers=new Map(),mapDrawEpoch=0,leafletReady=null;
const colors=[['#8fc9b0','#124638'],['#99b9e7','#18345b'],['#bea0d9','#43265b'],['#91c6cf','#16424d'],['#ddc28a','#4c391d'],['#c99b7d','#493326']];
const cityColors={dublin:colors[0],galway:colors[1],doolin:colors[1],edinburgh:colors[2],inverness:colors[3],glasgow:colors[3],london:colors[4],glencoe:colors[3],portree:['#eca9bd','#51273e']};
const text=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const attr=text,vals=C.values,alive=C.alive,uid=C.uid,copy=C.clone;
const prefs=()=>U?.preferences?.display||{};
const fx=()=>S.meta.rateLock?.base===S.meta.currency?S.meta.rateLock.rates:rates.base===S.meta.currency?rates.rates:{[S.meta.currency]:1};
const money=(n,cur=S?.meta.currency||'USD')=>n===null||n===undefined?'Unknown':new Intl.NumberFormat(undefined,{style:'currency',currency:cur}).format(n);
const today=()=>new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const localDate=(when,zone)=>{try{return new Intl.DateTimeFormat('en-CA',{timeZone:zone||undefined,year:'numeric',month:'2-digit',day:'2-digit'}).format(when);}catch(_){return today();}};
const shortDate=d=>d?new Date(d+'T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'}):'Dates open';
const dateSpan=(a,b)=>a?shortDate(a)+(b&&a!==b?' – '+shortDate(b):''):'Dates open';
const title=o=>C.title(o,U),activeScenario=()=>S.scenarios[sid],scenarios=()=>vals(S.scenarios).filter(alive);
const optButton=(label,action,data='',className='small')=>`<button type="button" class="${className}" data-action="${action}" ${data}>${label}</button>`;
const empty=(heading,body,button='')=>`<div class="empty"><h3>${text(heading)}</h3><p>${text(body)}</p>${button}</div>`;
function color(name,index=0){const key=String(name||'').toLowerCase();if(cityColors[key])return cityColors[key];let n=0;for(const ch of key)n=(n*31+ch.charCodeAt(0))>>>0;return colors[key?n%colors.length:index%colors.length];}
const colorAttr=(name,index)=>{const [c,b]=color(name,index);return `style="--city:${c};--city-bg:${b}"`;};
function toast(message){const el=document.getElementById('toast');el.textContent=message;el.style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.style.display='none',5000);}
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open('furlong-planner-v2',1);req.onupgradeneeded=()=>{req.result.createObjectStore('documents');};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function storeGet(key){return new Promise((resolve,reject)=>{const tx=db.transaction('documents');const r=tx.objectStore('documents').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function storePut(key,value){return new Promise((resolve,reject)=>{const tx=db.transaction('documents','readwrite');tx.objectStore('documents').put(value,key);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});}
function persist(){if(!db||!bundle)return Promise.resolve();const snapshot=copy({...bundle,state:S,user:U,queue,undo:undo.slice(-20),rates,offlineReady});saveChain=saveChain.then(()=>storePut(bundle.userId+':'+tid,snapshot)).catch(()=>{syncError='Browser storage is full or unavailable. Keep this page open until changes sync.';updateSync();});return saveChain;}
function integrate(data){bundle=data;S=data.state;U=data.user;for(const op of queue)C.patch(op.scope==='user'?U:S,op);}
function addChanges(changes,label='Edit',saveUndo=true){const ops=[],inverses=[];for(const [collection,id,next,scope='trip'] of changes){const doc=scope==='user'?U:S,before=collection==='meta'?doc.meta:doc[collection][id],op=C.operations(scope,collection,id,before,next);if(!op)continue;ops.push(op);inverses.unshift([collection,id,before?copy(before):{...copy(next),archived:true},scope]);C.patch(doc,op);}
if(!ops.length)return;queue.push(...ops);if(saveUndo)undo.push({label,changes:inverses,opIds:ops.map(o=>o.opId)});syncError='';persist();updateSync();clearTimeout(flushTimer);flushTimer=setTimeout(flush,400);}
function editEntity(collection,id,patch,scope='trip',label='Edit'){const doc=scope==='user'?U:S,before=collection==='meta'?doc.meta:doc[collection][id];if(!before)throw Error('This item is no longer available.');addChanges([[collection,id,{...copy(before),...patch},scope]],label);}
function updateSync(){document.querySelectorAll('[data-sync]').forEach(el=>{el.textContent=syncError?'Needs review':!navigator.onLine?(queue.length?`Offline · ${queue.length} pending`:'Offline · saved locally'):syncing?'Saving…':queue.length?`${queue.length} pending`:'Saved';el.classList.toggle('pending',Boolean(queue.length||syncError||!navigator.onLine));});const undoButton=document.querySelector('[data-action="undo"]');if(undoButton)undoButton.disabled=!undo.length;}
async function requestAPI(path,options={}){const response=await fetch(path,{...options,headers:{...(options.body instanceof FormData?{}:{'Content-Type':'application/json'}),'X-CSRF-Token':bundle?.csrf||'',...options.headers}});if(response.redirected&&response.url.includes('/login'))throw Error('Sign in again to sync. Your offline changes are retained.');return response;}
async function flush(){if(syncing||!queue.length||!navigator.onLine||document.getElementById('conflict-dialog').open)return;syncing=true;updateSync();const sent=queue.slice(0,2000);try{const response=await requestAPI(`/api/planner/${tid}/sync`,{method:'POST',body:JSON.stringify({operations:sent})});if(response.status===409){const data=await response.json();showConflicts(data);return;}if(!response.ok){const body=await response.text();throw Error(body.replace(/<[^>]*>/g,' ').trim().slice(-250)||'Changes could not sync.');}const data=await response.json();const acknowledged=new Set(sent.map(o=>o.opId));queue=queue.filter(o=>!acknowledged.has(o.opId));integrate(data);await persist();}catch(error){syncError=error.message;if(navigator.onLine)toast(error.message);}finally{syncing=false;updateSync();if(queue.length&&!syncError&&!document.getElementById('conflict-dialog').open)setTimeout(flush,200);}}
function showConflicts(data){const dialog=document.getElementById('conflict-dialog');dialog.innerHTML=`<div class="editor-header"><div><h2 id="conflict-title">Resolve overlapping edits</h2></div></div><div class="editor-body"><p class="muted">Unrelated changes combine automatically. Choose which value to keep for each field below.</p><form id="resolve-conflicts">${data.conflicts.map((c,i)=>`<div class="conflict"><strong>${text(c.field)}</strong><label><input type="radio" name="conflict-${i}" value="mine" checked> My change</label><pre>${text(typeof c.mine==='object'?JSON.stringify(c.mine,null,2):c.mine)}</pre><label><input type="radio" name="conflict-${i}" value="theirs"> Latest saved change</label><pre>${text(typeof c.theirs==='object'?JSON.stringify(c.theirs,null,2):c.theirs)}</pre></div>`).join('')}<button class="primary">Keep choices & sync</button></form></div>`;dialog.showModal();dialog.querySelector('form').onsubmit=e=>{e.preventDefault();data.conflicts.forEach((conflict,i)=>{const op=queue.find(o=>o.opId===conflict.opId);if(!op)return;const choice=new FormData(e.target).get('conflict-'+i);if(conflict.field==='record'){if(choice==='mine')op.create=true;else op.patch={};}else{op.base[conflict.field]=conflict.theirs;if(choice==='theirs')delete op.patch[conflict.field];}});queue=queue.filter(o=>Object.keys(o.patch).length);integrate(data);dialog.close();syncError='';persist();render();flush();};}
function undoLast(){const item=undo.pop();if(!item)return;const ids=new Set(item.opIds);if(!syncing&&item.opIds.every(id=>queue.some(op=>op.opId===id))){queue=queue.filter(op=>!ids.has(op.opId));for(const [col,id,prior,scope] of item.changes){const doc=scope==='user'?U:S;if(col==='meta')doc.meta=prior;else doc[col][id]=prior;}persist();}else addChanges(item.changes,'Undo '+item.label,false);render();toast('Undid '+item.label);}
function showEditor(heading,html,subtitle=''){clearTimeout(editorTimer);const pending=editor.pendingSave;editor.pendingSave=null;if(pending)pending();activeReturn=document.activeElement;editor.innerHTML=`<div class="editor-header"><div>${subtitle?`<span class="eyebrow">${text(subtitle)}</span>`:''}<h2 id="editor-title">${text(heading)}</h2></div><button type="button" data-close-editor aria-label="Close editor">×</button></div><div class="editor-body">${html}</div>`;if(!editor.open)editor.showModal();editor.querySelector('[data-close-editor]').onclick=()=>editor.close();editor.querySelector('input,select,textarea,button')?.focus({preventScroll:true});editor.scrollTop=0;}
editor.addEventListener('close',()=>{clearTimeout(editorTimer);if(editor.pendingSave){editor.pendingSave();editor.pendingSave=null;}if(activeReturn?.isConnected)activeReturn.focus();});
editor.addEventListener('click',e=>{if(e.target===editor)editor.close();});
function formValues(form){const result={};for(const input of form.querySelectorAll('[name]')){if(input.type==='checkbox')result[input.name]=input.checked;else if(input.type==='number')result[input.name]=input.value===''?null:Number(input.value);else result[input.name]=input.value;}return result;}
function field(label,name,value='',kind='text',extra=''){return `<label>${text(label)}${kind==='textarea'?`<textarea name="${attr(name)}" ${extra}>${text(value)}</textarea>`:`<input name="${attr(name)}" type="${kind}" value="${attr(value)}" ${kind==='number'?'step="any"':''} ${extra}>`}</label>`;}
function select(label,name,value,choices,extra=''){return `<label>${text(label)}<select name="${attr(name)}" ${extra}>${choices.map(([v,t])=>`<option value="${attr(v)}" ${String(v)===String(value)?'selected':''}>${text(t)}</option>`).join('')}</select></label>`;}
function directLink(item,ideaId=item.ideaId){
 const url=item.website||U.ideas[ideaId]?.website||'';
 try{if(['http:','https:'].includes(new URL(url).protocol))return url;}catch(_){}
 return '';
}
function linkActions(item,action,id,part=''){
 const url=directLink(item);
 return `<div class="add-row">${url?`<a href="${attr(url)}" target="_blank" rel="noopener noreferrer">Open direct link ↗</a>`:''}${optButton(url?'Edit link':'Add link',action,`data-id="${id}" ${part?`data-part="${part}"`:''}`)}</div>`;
}
function linkField(value=''){
 return field('Direct link','website',value,'url','maxlength="2048" pattern="https?://.+"');
}
function dayChoices(scenarioId){
 return vals(S.days).filter(d=>alive(d)&&d.scenarioId===scenarioId).sort((a,b)=>(dayDate(a)||'9999').localeCompare(dayDate(b)||'9999')||C.byPosition(a,b)).map(d=>[d.id,(dayDate(d)?shortDate(dayDate(d)):'Day '+(Number(d.position||0)+1))+' · '+(S.stops[d.stopId]?.name||'Unassigned')]);
}
function quoteAmountFields(q,prefix='',label='Quoted price (optional)'){
 return field(label,prefix+'amount',q.amount??'','number','min="0" max="1000000000"')+
  field('Currency',prefix+'currency',q.currency||S.meta.currency,'text','required minlength="3" maxlength="3" pattern="[A-Za-z]{3}"');
}
function quoteFields(q,prefix='',includeAmount=true){
 return `<div class="form-grid">${includeAmount?quoteAmountFields(q,prefix):''}${select('Pricing basis',prefix+'basis',q.basis||'total',[['total','Total for the group'],['person','Per person'],['room-night','Per room, per night'],['vehicle-day','Per vehicle, per day'],['unit','Custom unit']])}${field('People / rooms / vehicles / units',prefix+'quantity',q.quantity??1,'number','required min="0.01" max="1000000000"')}${field('Nights / days / repetitions',prefix+'units',q.units??1,'number','required min="0.01" max="1000000000"')}</div>`;
}
const templates=()=>vals(U.templates).filter(x=>!x.archived).map(x=>[x.id,x.name]);
function autosave(form,callback){let dirty=false;const save=()=>{if(!dirty)return;if(!form.reportValidity())return;dirty=false;callback(formValues(form));editor.querySelector('[data-editor-saved]')?.replaceChildren(document.createTextNode('Saved to working plan.'));};form.addEventListener('input',()=>{dirty=true;clearTimeout(editorTimer);editorTimer=setTimeout(save,600);});form.addEventListener('change',()=>{dirty=true;clearTimeout(editorTimer);save();});form.addEventListener('submit',e=>{e.preventDefault();dirty=true;save();});editor.pendingSave=save;}
function regionTime(st){return st?.timeZone||(['Dublin','Galway'].includes(st?.location)?'Europe/Dublin':['London','Edinburgh','Glasgow','Inverness','Glencoe'].includes(st?.location)?'Europe/London':Intl.DateTimeFormat().resolvedOptions().timeZone);}
function dayDate(d){if(d.date)return d.date;const st=S.stops[d.stopId];return st?.startDate?C.datePlus(st.startDate,Number(d.position||0)):null;}
function summary(o){const tpl=U.templates[o.type]||U.templates.idea;return (tpl.summaryFields||[]).map(k=>o.fields?.[k]).filter(v=>v!==null&&v!==undefined&&v!=='').map(text).join(' · ');}
function notesHTML(item){return C.itemNotes(item,U,S).map(n=>`<p class="option-note">${text(n)}</p>`).join('');}
function activityPrice(a){const o=S.options[a.optionId];if(!alive(o)||o.scenarioId!==a.scenarioId)return '';const c=C.cost(S,o,fx()),selected=S.groups[o.groupId]?.selectedId===o.id;return `<small class="activity-price">${c.unknown?'Quote needed':money(c.amount)} · ${selected?'Included in budget':'Quote only; not in budget'}${c.provisional?' · Recheck quote':''}</small>`;}
function optionPartsHTML(option){
 const parts=option.parts||[];
 const optionAttrs=`data-id="${attr(option.id)}"`;
 return `<div class="option-parts">
  ${parts.length?`<ol class="option-part-list" aria-label="Option parts">${parts.map(part=>{
   const mode=part.fields?.mode||U.templates[part.type]?.name||part.type;
   return `<li><button type="button" class="option-part-link" data-action="part" ${optionAttrs} data-part="${attr(part.id)}">
    <span>${text(part.name)}</span><small class="muted">${text(mode)}</small>
   </button></li>`;
  }).join('')}</ol>`:''}
  ${optButton('+ Add a part','add-part',optionAttrs,'small')}
 </div>`;
}
function tripHeaderHTML(){
 const context=P.tripContext(S,sid),format=d=>new Date(d+'T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
 const dates=context.start?format(context.start)+(context.end!==context.start?' – '+format(context.end):''):'Dates not set';
 return `<ul class="trip-context" aria-label="Trip summary"><li>${text(dates)}</li><li>${context.travelers?context.travelers+' '+(context.travelers===1?'traveler':'travelers'):'No travelers added'}</li></ul>`;
}
function itineraryDateWarningsHTML(){
 const {warnings}=P.itineraryDateReview(S,sid);
 if(!warnings.length) return '';
 return `<section class="rail-card" aria-labelledby="itinerary-date-warnings">
  <h3 id="itinerary-date-warnings">Check itinerary dates</h3>
  <div class="notice-list">${warnings.map(({group,option,part,messages})=>`<article class="notice">
   <button type="button" data-action="${part?'part':'option'}" data-id="${attr(option.id)}" ${part?`data-part="${attr(part.id)}"`:''}>
    <strong>${text([group.name,title(option),part?.name].filter(Boolean).join(' · '))} ↗</strong>
    ${messages.map(message=>`<p>${text(message)}</p>`).join('')}
   </button>
  </article>`).join('')}</div>
 </section>`;
}
function statusesHTML(option,group){return P.optionStatuses(S,option,group,fx()).map(status=>`<span class="badge ${['Booked','Paid','Confirmed','Booked / confirmed'].includes(status)?'booked':status==='Selected'?'selected':''}">${text(status)}</span>`).join('');}
function comparisonFactsHTML(option){return `<dl class="comparison-facts">${P.comparisonFacts(option).map(f=>`<div><dt>${text(f.label)}</dt><dd>${text(f.value)}</dd></div>`).join('')}</dl>`;}
function quoteCheckedHTML(q){
 const date=String(q?.checkedAt||'').slice(0,10);
 return `<small class="quote-checked">${P.validDate(date)?'Quote checked '+text(new Date(date+'T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})):'Quote date not recorded'}</small>`;
}
function mapToggleButton(key,label='Map',extra=''){
 const open=view==='plan'&&planMapOpen&&mapOriginKey===key;
 return optButton(open?'Close map':label,'map-focus',`data-key="${attr(key)}" aria-pressed="${open}" ${extra}`,'small quiet');
}
function optionCard(o,g,activity=null){
 const c=C.cost(S,o,fx()),reservation=C.booking(S,o),q=reservation?.quote||o.quote,url=directLink(o),key=activity?'activity:'+activity.id:'option:'+o.id;
 const cityChoice=!activity&&g.stopId&&['hotel','accommodation','castle','transport','flight'].includes(g.type);
 const price=c.unknown?(q?.amount!=null?'Conversion needed':o.parts?.length?'Incomplete estimate':'Quote needed'):money(c.amount);
 const choiceActions=`${g.selectedId===o.id?optButton(cityChoice?'Deselect':'Selected','unselect',`data-id="${attr(g.id)}" aria-label="Clear selection of ${attr(title(o))}"`):optButton('Select','select',`data-id="${attr(o.id)}" aria-label="Select ${attr(title(o))}"`,'small choose')}${optButton('Edit price','option-price',`data-id="${attr(o.id)}"`)}`;
 return `<details class="option-card comparison-option itinerary-option ${activity?'day-option':''} ${g.selectedId===o.id?'selected':''}" id="item-${attr(o.id)}" data-map-key="${attr(key)}" ${planDisclosure('option-'+o.id,false)}>
  <summary class="option-summary">${activity?`<span class="activity-time">${text(activity.time||activity.timeBlock||'Anytime')}</span>`:''}<span class="option-summary-main"><strong>${text(activity?.name||title(o))}</strong><span class="option-summary-meta">${activity?'':text(dateSpan(o.fields?.startDate,o.fields?.endDate))}${statusesHTML(o,g)}${c.provisional?'<span class="badge provisional">Recheck quote</span>':''}</span></span><span class="option-summary-price">${price}<small>group</small></span>
   ${cityChoice?choiceActions:''}
   ${optButton('Edit',activity?'activity':'option',`data-id="${attr(activity?.id||o.id)}" aria-label="Edit ${attr(activity?.name||title(o))}"`,'small quick-edit')}</summary>
  <div class="option-expanded">${comparisonFactsHTML(o)}<div class="option-secondary option-details">${summary(o)}</div>
   <div class="option-price"><small>Group ${reservation?'reservation':'estimate'} · ${text(S.meta.currency)}</small><strong>${price}</strong>${q?.amount!=null&&q.currency&&q.currency!==S.meta.currency?`<small>Quoted ${money(C.quoteTotal(q),q.currency)}</small>`:''}${quoteCheckedHTML(q)}</div>
   <div class="option-actions">${activity?optButton('Remove from schedule','unschedule-activity',`data-id="${attr(activity.id)}"`,'small danger'):''}${cityChoice?'':choiceActions}${optButton('Edit details','option',`data-id="${attr(o.id)}"`)}${url?`<a class="button small" href="${attr(url)}" target="_blank" rel="noopener noreferrer">Listing ↗</a>`:''}${P.coordinates(U.ideas[o.ideaId])?mapToggleButton(key):''}${!activity&&['activity','restaurant','idea'].includes(o.type)?optButton('Assign to a day','schedule-option',`data-id="${attr(o.id)}"`):''}${optButton('···','option-more',`data-id="${attr(o.id)}" aria-label="More actions for ${attr(title(o))}"`,'small quiet')}</div>
   ${o.parts?.length||['transport','flight'].includes(o.type)?optionPartsHTML(o):''}${notesHTML(o)}${activity?notesHTML(activity):''}
  </div></details>`;
}
function categoryIcon(type){
 const paths={hotel:'M4 20V5h16v15M2 20h20M8 9h2m4 0h2M8 13h2m4 0h2M10 20v-4h4v4',castle:'M4 20V8h4V4h3v4h2V4h3v4h4v12M9 20v-5h6v5',flight:'m3 12 7 1 8 8 2-1-5-8 6-5-1-2-9 4-6-4-2 1 4 5Z',transport:'M6 17V5h12v12H6Zm0-7h12M8 17l-3 4m11-4 3 4M8 14h1m6 0h1',restaurant:'M5 3v6c0 3 4 3 4 0V3M7 3v18M18 3c-4 4-4 9 0 9V3Zm0 9v9',activity:'m3 19 5-9 4 6 3-4 6 7H3Zm13-14h.01'};
 return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[type]||'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0ZM12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'}"/></svg>`;
}
function ideaImageURL(idea){
 try{const url=new URL(idea.image?.url,location.origin);if(idea.image?.url&&['http:','https:'].includes(url.protocol))return url.href;}catch(_){}
 return '';
}
function ideaCardHTML(idea,locationLabel){
 const options=P.ideaOptions(S,sid,idea.id),single=options.length===1?options[0]:null,group=single&&S.groups[single.groupId],cost=single&&C.cost(S,single,fx());
 const url=directLink(idea),image=ideaImageURL(idea),kind=U.templates[idea.type]?.name||idea.type||'Idea';
 const dated=vals(S.activities).find(a=>alive(a)&&a.scenarioId===sid&&a.ideaId===idea.id&&alive(S.days[a.dayId]));
 const selected=options.some(o=>S.groups[o.groupId]?.selectedId===o.id);
 const status=dated?(dayDate(S.days[dated.dayId])?'On '+shortDate(dayDate(S.days[dated.dayId])):'On the itinerary'):selected?'On the itinerary':options.length?'Being compared':'Saved only';
 const quick=canSchedule(idea)&&(!options.length||(single&&canSchedule(single)));
 const badges='<span class="badge">'+text(status)+'</span>';
 return `<article class="idea-card research-card" ${colorAttr(locationLabel||idea.type)}>
  <div data-image-type="${attr(idea.type)}" class="research-cover ${image?'has-photo':'no-photo'}">${image?`<img src="${attr(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:`<div class="research-placeholder">${categoryIcon(idea.type)}<span>${text(kind)}</span></div>`}
   <button class="photo-action small" type="button" data-action="idea" data-id="${attr(idea.id)}" aria-label="${image?'Change':'Add'} photo for ${attr(idea.name)}">${image?'Change photo':'Add photo'}</button></div>
  <div class="idea-body"><div class="research-heading"><span class="research-type">${text(kind)}</span><button class="favorite-toggle small quiet" type="button" data-action="favorite" data-id="${attr(idea.id)}" aria-label="Favorite ${attr(idea.name)}" aria-pressed="${Boolean(idea.favorite)}">${idea.favorite?'♥':'♡'}</button></div>
   <h3><button class="idea-title" type="button" data-action="idea" data-id="${attr(idea.id)}">${text(idea.name)}</button></h3>
   <p class="research-location">${text(idea.location||'Location not set')}</p>
   <div class="research-status">${badges}</div>
   <div class="research-details"><span>${single?text(dateSpan(single.fields?.startDate,single.fields?.endDate)):options.length?options.length+' options in this itinerary':'Not in this itinerary'}</span><strong>${single?(cost.unknown?'Price not added':money(cost.amount)+' group'):''}</strong></div>
   ${idea.notes?`<p class="research-notes">${text(idea.notes)}</p>`:''}
   ${single?quoteCheckedHTML(C.booking(S,single)?.quote||single.quote):''}
   <div class="research-actions">${url?`<a class="button small" href="${attr(url)}" target="_blank" rel="noopener noreferrer">Listing ↗</a>`:''}${optButton('Edit','idea',`data-id="${attr(idea.id)}"`)}${dated?optButton('View day','jump',`data-id="${attr(dated.dayId)}"`,'small idea-main-action'):quick?optButton('Add to day','quick-day',`data-id="${attr(idea.id)}" data-option="${attr(single?.id||'')}"`,'small idea-main-action')+(single?optButton('View options','jump',`data-id="${attr(single.groupId)}"`):''):options.length?optButton('View options','jump',`data-id="${attr(options[0].groupId)}"`,'small idea-main-action'):optButton('Add to itinerary','use-idea',`data-id="${attr(idea.id)}"`,'small idea-main-action')}</div>
  </div></article>`;
}
function optionEntryActions(g){return `<div class="add-row option-entry-actions">${flightAction(g)}${optButton(g.type==='hotel'?'+ Add stay':'+ Add option','add-option',`data-group="${attr(g.id)}"`)}${optButton('Use saved idea','pick-idea',`data-group="${attr(g.id)}"`)}</div>`;}
function legRows(o){return (o?.parts||[]).map(p=>{const f=p.fields||{},places=[f.origin||f.from,f.destination||f.to].filter(Boolean).join(' → ');return `<li><strong>${text(places||p.name||f.mode||'Travel leg')}</strong><span>${[f.startDate?shortDate(f.startDate):'',f.departureTime,f.arrivalTime?'Arrive '+f.arrivalTime:'',f.pickup,f.dropoff].filter(Boolean).map(text).join(' · ')}</span></li>`;}).join('');}
function groupCard(g,visibleOptions=null,scope='',flat=false){
 const opts=visibleOptions||C.options(S,g.id),suffix=scope?'-'+scope:'',key='group-'+g.id+suffix;
 const heading=`<strong>${text(g.name)}</strong><span>${opts.length} ${opts.length===1?'option':'options'}</span>`;
 const tools=`<div class="group-tools">${optButton(g.type==='flight'?'Route & placement':'Group settings','group',`data-id="${attr(g.id)}"`,'small quiet')}</div>`;
 const body=`<div class="group-content">${alive(S.options[g.selectedId])?'':allowanceHint(g)}${flat?'':tools}${g.notes?`<p class="option-note">${text(g.notes)}</p>`:''}<div class="option-list">${opts.length?opts.map(o=>optionCard(o,g)).join(''):'<p class="muted">No options saved.</p>'}</div>${optionEntryActions(g)}</div>`;
 const attrs=`class="decision-group itinerary-group" id="${attr(key)}" data-group-id="${attr(g.id)}"`;
 const redundant=flat&&!scope&&g.name?.trim().toLowerCase()==='accommodation';
 return flat?`<section ${attrs}><div class="group-summary">${redundant?'':heading}${tools}</div>${body}</section>`:`<details ${attrs} ${planDisclosure(key,false)}><summary class="group-summary">${heading}</summary>${body}</details>`;
}
function activityOrder(a,b){const minutes=x=>{if(/^\d\d:\d\d$/.test(x.time||''))return Number(x.time.slice(0,2))*60+Number(x.time.slice(3));const block=(prefs().timeBlocks||[]).find(t=>t.name===x.timeBlock);if(block?.start)return Number(block.start.slice(0,2))*60+Number(block.start.slice(3));return 2000;};return minutes(a)-minutes(b)||(a.position||0)-(b.position||0);}
function planDisclosure(key,initial=false){
 return `data-plan-disclosure="${attr(key)}" ${(planDisclosures.get(key)??initial)?'open':''}`;
}
function plannedDays(){
 const days=C.stops(S,sid).flatMap(st=>vals(S.days).filter(day=>alive(day)&&day.scenarioId===sid&&day.stopId===st.id))
  .sort((a,b)=>(dayDate(a)||'9999').localeCompare(dayDate(b)||'9999')||C.byPosition(a,b));
 return days;
}
function previewDays(days){
 const now=today(), upcoming=days.filter(d=>dayDate(d)&&dayDate(d)>=now);
 return (upcoming.length?upcoming:days).slice(0,3);
}
function navSymbol(key){
 const paths={
  overview:'M3 3h18v18H3zM3 10h18',stays:'M3 17V7m18 10V7M3 14h18M6 10h5v4',transport:'M3 6h18v12H3zM7 18v3m10-3v3',reservations:'M4 3h16v18H4zM8 8h8m-8 4h8m-8 4h5',plan:'M6 3v4m12-4v4M3 10h18M3 5h18v16H3zM7 14h3m4 0h3M7 17h3',
  ideas:'M6 4h12v17l-6-4-6 4z',
  map:'M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3zM9 3v15m6-12v15',
  compare:'M3 7h17l-4-4m4 14H3l4 4',
  travel:'M3 14l8-4 2-7 2 1v5l6-2-1 3-5 3v6l-2 2-2-7-6 2z',
  tasks:'M3 6l2 2 4-5M3 16l2 2 4-5M13 6h8m-8 10h8',
  budget:'M21 9V6H3v14h18v-5M3 6l14-3v3m5 4h-7v5h7z',
  settings:'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zm6 10h4v4h-4z'
 };
 return `<svg class="nav-symbol" width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
}
function routeHeader(stops){
 if(!stops.length)return '';
 const names=stops.map(st=>st.name||st.location);
 const label=names.length===1?names[0]:names[0]+' → '+names.at(-1);
 return `<button type="button" class="trip-map-link" data-action="view" data-view="map" aria-label="Open map for ${attr(label)}">${navSymbol('map')}Open map</button>`;
}
function stopShortcuts(stop,days){
 const local=days.filter(d=>d.stopId===stop.id);
 return `<h3>${text(stop.name)}</h3>
 ${local.map(d=>{
  const items=vals(S.activities).filter(a=>alive(a)&&a.scenarioId===sid&&a.dayId===d.id).sort(activityOrder);
  const first=items[0]?.name||U.ideas[items[0]?.ideaId]?.name;
  const title=d.title?.trim()||(first?first+(items.length>1?' +'+(items.length-1):''):'Open day');
  const date=dayDate(d);
  const label='Day '+(days.indexOf(d)+1)+(date?' · '+shortDate(date):'');
  return optButton(`<strong>${text(label)}</strong>${title?`<span>${text(title)}</span>`:''}`,'jump',`data-id="${attr(d.id)}"`,'small quiet');
 }).join('')||`<p class="muted">No days planned here yet.</p>${optButton('+ Day','add-day',`data-stop="${attr(stop.id)}"`)}`}`;
}
function planPreview(){
 const days=plannedDays(),stops=C.stops(S,sid);
 const stop=stops.find(st=>st.id===routeStopId)||stops[0];
 if(!stop)return '';
 return `<div class="plan-preview"><div class="city-shortcuts" data-city="${attr(stop.id)}">${stopShortcuts(stop,days)}</div>
 ${days.length?select('Jump to any day','jump-day','',[['',days.length+' '+(days.length===1?'day':'days')+' planned'],...days.map((d,i)=>[d.id,['Day '+(i+1),dayDate(d)?shortDate(dayDate(d)):'',S.stops[d.stopId].name].filter(Boolean).join(' · ')])]):''}
 </div>`;
}
function syncStopShortcuts(id){
 const panel=app.querySelector('.city-shortcuts');
 if(!panel||panel.dataset.city===id)return;
 panel.dataset.city=id;panel.scrollTop=0;
 panel.innerHTML=stopShortcuts(S.stops[id],plannedDays());
}
function jumpToDay(id){
 if(!alive(S.days[id])||S.days[id].scenarioId!==sid)return;
 if(planMapOpen&&matchMedia('(max-width:1099px)').matches){planMapOpen=false;mapOriginKey=mapFocusKey='';}
 routeStopId=routeJumpId=S.days[id].stopId;
 jump(id);
}
function dayCard(entry,initial){
 const d=entry.day,activities=entry.activities.slice().sort((a,b)=>activityOrder(a.activity,b.activity)),date=dayDate(d);
 const allDays=plannedDays();
 const number=allDays.findIndex(day=>day.id===d.id)+1,dateLabel=date?new Date(date+'T12:00:00Z').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'}):'Date not set';
 return `<details class="day itinerary-day" id="day-${attr(d.id)}" ${planDisclosure('day-'+d.id,initial)}><summary class="plan-summary day-summary"><span class="day-number">Day ${String(number).padStart(2,"0")}</span><span class="day-summary-title"><strong>${text(dateLabel)}</strong><span>${text(d.title||'Open day')}</span></span><span class="day-count">${activities.length} ${activities.length===1?'activity':'activities'}</span></summary>
 <div class="plan-day-content">${notesHTML(d)}<div class="day-activities">${activities.map(({activity:a,option:o})=>o?optionCard(o,S.groups[o.groupId],a):`<div class="activity itinerary-activity" data-map-key="activity:${attr(a.id)}"><span class="time">${text(a.time||a.timeBlock||'Anytime')}</span><button data-action="activity" data-id="${attr(a.id)}">${text(a.name||U.ideas[a.ideaId]?.name)}${a.confirmed?'<small>Confirmed</small>':''}${activityPrice(a)}<span class="edit-hint">Edit</span></button>${P.coordinates(U.ideas[a.ideaId])?mapToggleButton('activity:'+a.id):''}${notesHTML(a)}</div>`).join('')||'<p class="day-empty">No activities assigned to this day.</p>'}</div>
 ${entry.groups.length?`<div class="day-options"><p class="muted">Options dated for this day</p>${entry.groups.map(({group,options})=>groupCard(group,options,d.id,true)).join('')}</div>`:''}
 <div class="add-row day-actions">${optButton('+ Activity','add-activity',`data-day="${attr(d.id)}"`)}${optButton('Use saved item','day-idea',`data-day="${attr(d.id)}"`)}${optButton('Edit day','day',`data-id="${attr(d.id)}"`,'small quiet')}</div></div></details>`;
}
function cityServices(stop,entries){
 const lodging=[],transport=[];
 for(const entry of entries){
  const type=entry.options[0]?.type||entry.group.type;
  (['flight','transport'].includes(type)?transport:lodging).push(entry);
 }
 const cards=list=>list.map(({group,options})=>groupCard(group,options,'',true)).join('');
 const add=optButton('+ Accommodation','new-stay',`data-stop="${attr(stop.id)}" data-type="hotel"`);
 return `<section class="city-lodging"><div class="city-days-heading"><h3>Accommodation</h3>${lodging.length?'':add}</div>${cards(lodging)}</section>
  ${transport.length?`<section class="city-transport"><div class="city-days-heading"><h3>Local transport</h3></div>${cards(transport)}</section>`:''}`;
}
function stopCard(st,firstDay,initial){
 const layout=P.stopItinerary(S,sid,st.id),range=dateSpan(st.startDate,st.startDate?C.datePlus(st.startDate,Number(st.nights||0)):'');
 return `<section class="stop" data-map-key="stop:${attr(st.id)}" id="stop-${attr(st.id)}" ${colorAttr(st.location||st.name)} draggable="true" data-stop-id="${attr(st.id)}"><details ${planDisclosure('stop-'+st.id,initial)}><summary class="plan-summary plan-stop-summary"><span class="plan-summary-title"><span class="plan-stop-name">${text(st.name)}</span><span class="plan-nights">${layout.days.length} ${layout.days.length===1?'day':'days'} planned</span></span><span class="plan-summary-meta">${text(range)}</span></summary>
 <div class="plan-stop-content"><div class="stop-actions plan-stop-actions"><button class="drag-handle" aria-label="Drag ${attr(st.name)} to reorder" title="Drag to reorder">⠿</button>${optButton('Move to…','move-stop',`data-id="${attr(st.id)}"`)}${optButton('Edit city','stop',`data-id="${attr(st.id)}"`)}${mapToggleButton('stop:'+st.id)}${optButton('Copy','copy-stop',`data-id="${attr(st.id)}"`,'small quiet')}</div>${st.notes?`<p class="option-note plan-stop-note">${text(st.notes)}</p>`:''}

 <div class="city-days-heading"><h3>Daily schedule</h3>${optButton('+ Day','add-day',`data-stop="${attr(st.id)}"`)}</div><div class="day-grid">${layout.days.map(entry=>dayCard(entry,entry.day.id===firstDay?.id)).join('')||'<p class="day-empty">Add a day to start this city’s itinerary.</p>'}</div>
 <div class="city-services">${cityServices(st,layout.stays)}</div>
 ${layout.unscheduled.length?`<details class="city-support" ${planDisclosure('unscheduled-'+st.id,false)}><summary class="group-summary"><strong>Not assigned to a day</strong><span>${layout.unscheduled.reduce((n,g)=>n+g.options.length,0)} options</span></summary><div class="city-support-content">${layout.unscheduled.map(({group,options})=>groupCard(group,options,'unscheduled',true)).join('')}</div></details>`:''}
 <div class="add-row city-add-actions">${optButton('+ Compare options','add-group',`data-stop="${attr(st.id)}"`)}</div></div></details></section>`;
}
function noticeLabel(n){
 const city=S.stops[n.target]?.name;
 return city&&!n.name?.includes(city)?city+' · '+n.name:n.name;
}
function attentionHTML(issues){if(!issues.length)return '';return `<div class="notice-list">${issues.length?issues.map((n,i)=>`<article class="notice"><button data-action="notice" data-index="${i}"><strong>${text(noticeLabel(n))} ↗</strong><p>${text(n.detail)}</p></button><button class="dismiss" data-action="dismiss" data-index="${i}">Mark intentional / dismiss</button></article>`).join(''):''}</div>`;}
function budgetRail(){const b=C.budget(S,sid,fx());b.unknown+=unpricedActivities(S).length;if(!C.groups(S,sid).length&&!b.amount&&!b.paid&&!vals(S.expenses).some(e=>alive(e)&&e.scenarioId===sid))return '';return `<section class="rail-card rail-budget"><h3>Trip budget</h3><div class="cost-track" aria-hidden="true"><i style="width:${Math.min(100,Math.max(0,100*b.amount/(activeScenario().budget||1)))}%"></i></div><div class="metric-line"><span>Estimated trip total${b.provisional?'*':''}</span><strong>${money(b.amount)}</strong></div><div class="metric-line"><span>Recorded payments</span><strong>${money(b.paid)}</strong></div><div class="metric-line"><span>Food allowance</span><strong>${money(activeScenario()?.foodAllowance||0)}</strong></div><div class="metric-line total"><span>Budget remaining</span><strong class="${b.remaining<0?'negative':''}">${money(b.remaining)}</strong></div><p class="budget-limit">Ceiling · ${money(activeScenario().budget||0)}</p>${b.unknown?`<p class="muted"  style="margin-top:9px">${b.unknown} missing ${b.unknown===1?'price':'prices'} or conversions. Total incomplete.</p>`:''}${b.provisional?'<p class="muted" style="margin-top:9px">* Includes previous quotes to recheck.</p>':''}<div class="add-row">${optButton('View budget →','view', 'data-view="budget"')}</div></section>`;}
function relevantTasks(){return vals(S.tasks).filter(t=>alive(t)&&(!t.scenarioId||t.scenarioId===sid)&&t.status!=='Done').sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999'));}
function taskRail(){if(!prefs().tasksEnabled)return '';return `<section class="rail-card rail-tasks"><h3>Planning tasks</h3>${relevantTasks().slice(0,5).map(t=>`<div class="activity"><button data-action="task" data-id="${t.id}">${text(t.name)}<small>${text(t.dueDate||'No due date')}</small></button></div>`).join('')||'<p class="muted">No planning tasks yet.</p>'}<div class="add-row">${optButton('+ Task','add-task')}</div></section>`;}
function transfers(){return C.groups(S,sid).filter(g=>!g.stopId);}
// Navigation and onboarding belong to this browser, never the shared trip document.
const localPlanState=new Map();
function planPreference(name,value){
 const key=['furlong',bundle.userId,tid,sid,name].join('.');
 if(value!==undefined){
  localPlanState.set(key,value);
  try{localStorage.setItem(key,JSON.stringify(value));}catch(_){}
 }
 if(!localPlanState.has(key)){
  try{localPlanState.set(key,JSON.parse(localStorage.getItem(key)));}catch(_){}
 }
 return localPlanState.get(key);
}
function rememberPlace(stopId,dayId=null){
 const last=planPreference('place');
 if(last?.stopId!==stopId||last?.dayId!==dayId)planPreference('place',{stopId,dayId});
}
function restorePlace(){
 if(view!=='plan')return;
 const last=planPreference('place');
 const stop=C.stops(S,sid).find(st=>st.id===last?.stopId);
 if(!stop)return;
 const day=plannedDays().find(d=>d.stopId===stop.id&&d.id===last.dayId);
 routeJumpId=routeStopId=stop.id;
 jump(day?.id||stop.id,true);
}
function tripIdeas(){
 const linked=new Set([...vals(S.options),...vals(S.activities)].filter(alive).map(item=>item.ideaId));
 return vals(U.ideas).filter(i=>alive(i)&&(i.originTripId===tid||linked.has(i.id)));
}
function gettingStarted(stops){
 const days=plannedDays();
 if(planPreference('skipSetup')||(!planPreference('started')&&days.length))return '';
 if(!planPreference('started'))planPreference('started',true);
 const stop=stops.find(st=>st.id===routeStopId)||stops[0];
 const hasIdea=tripIdeas().length>0;
 const steps=[
  [true,'Trip created'],
  [!!stop,stop?'Destination added':'Add a destination','add-stop'],
  [hasIdea,hasIdea?'Idea saved':'Save an idea','add-idea'],
  [!!days.length,days.length?'First day planned':'Plan a day','first-day'],
  [!!planPreference('budgetSeen'),planPreference('budgetSeen')?'Budget reviewed':'Review budget','view','data-view="budget"']
 ];
 if(steps.every(([done])=>done)){planPreference('skipSetup',true);return '';}
 return `<section class="start-guide" aria-label="Getting started">
  <div><strong>Getting started · ${steps.filter(([done])=>done).length} of 5</strong>${optButton('Skip guide','skip-guide','','small quiet')}</div>
  <ul>${steps.map(([done,label,action,data])=>`<li>${done?'<span>✓ '+label+'</span>':optButton(label,action,data)}</li>`).join('')}</ul>
 </section>`;
}
function unpricedActivities(state){
 return vals(state.activities).filter(a=>alive(a)&&a.scenarioId===sid&&alive(state.days[a.dayId])&&!alive(state.options[a.optionId]));
}
function reviewHTML(){
 const issues=C.notices(S,U,sid,fx()),budget=C.budget(S,sid,fx());
 const missing=budget.unknown+unpricedActivities(S).length;
 if(!issues.length&&!missing&&!budget.provisional)return '';
 const costs=missing?missing+(missing===1?' missing price or rate':' missing prices or rates')+' · Estimate incomplete':'Review quotes';
 return `<div class="plan-review">
 ${issues.length?`<details ${planDisclosure('review-'+sid)}><summary>Needs attention (${issues.length})</summary>${attentionHTML(issues)}</details>`:''}
 ${missing||budget.provisional?optButton(costs+' →','review-prices','','small quiet'):''}
 </div>`;
}
const canSchedule=item=>['activity','restaurant','idea'].includes(item.type);
function startDay(stopId,onSaved){
 if(!C.stops(S,sid).length){
  openStop(null,id=>openDay(null,id,onSaved));
  return;
 }
 openDay(null,stopId||C.stops(S,sid)[0].id,onSaved);
}
function matchesStop(idea,stop){
 const location=idea?.location?.trim().toLowerCase();
 return !!location&&[stop?.name,stop?.location].some(name=>name?.trim()&&location.includes(name.trim().toLowerCase()));
}
function chooseIdeaDay(ideaId,optionId){
 const idea=U.ideas[ideaId],option=S.options[optionId],stops=C.stops(S,sid);
 const stop=stops.find(st=>st.id===S.groups[option?.groupId]?.stopId)||stops.find(st=>matchesStop(idea,st))||stops.find(st=>st.id===routeStopId)||stops[0];
 const days=plannedDays();
 const choices=days.map((d,i)=>({d,label:['Day '+(i+1),dayDate(d)&&shortDate(dayDate(d)),S.stops[d.stopId].name,d.title].filter(Boolean).join(' · ')}));
 choices.sort((a,b)=>Number(b.d.stopId===stop?.id)-Number(a.d.stopId===stop?.id));
 showEditor('Add '+(option?title(option):idea.name)+' to a day',
  `<div class="choose-day">${choices.map(({d,label})=>`<button type="button" data-destination="${attr(d.id)}">${text(label)}</button>`).join('')}
  <button type="button" data-new-day class="${days.length?'':'primary'}">${stop?'+ Plan a day in '+text(stop.name):'Add a destination and plan a day'}</button>
  ${option?'':'<button type="button" class="quiet" data-compare>Compare as an option instead</button>'}</div>`,activeScenario().name);
 function place(id){
  const day=S.days[id];
  if(!alive(day)||day.scenarioId!==sid)return;
  const existing=vals(S.activities).find(a=>alive(a)&&a.scenarioId===sid&&a.ideaId===ideaId);
  if(existing&&alive(S.days[existing.dayId])){editor.close();jumpToDay(existing.dayId);return;}
  const activityId=existing?.id||uid();
  const change=option?C.scheduleActivityChange(S,option,day,title(option),option.fields||{}):
   ['activities',activityId,{id:activityId,scenarioId:sid,ideaId,name:idea.name,time:'',timeBlock:'Anytime',notes:'',confirmed:false,archived:false,...existing,dayId:id,position:vals(S.activities).filter(a=>alive(a)&&a.dayId===id).length}];
  addChanges([change],'Schedule saved idea');
  editor.close();jumpToDay(id);toast('Added to '+S.stops[day.stopId].name+'. You can undo this.');
 }
 for(const button of editor.querySelectorAll('[data-destination]'))button.onclick=()=>place(button.dataset.destination);
 editor.querySelector('[data-new-day]').onclick=()=>startDay(stop?.id,place);
 if(!option)editor.querySelector('[data-compare]').onclick=()=>pickIdea(null,ideaId);
}
function planHTML(){
 const stops=C.stops(S,sid),slots=C.journeySlots(S,sid),firstDay=previewDays(plannedDays())[0];
 const connected=new Set(transfers().map(group=>C.connectionStops(stops,group)?.[0].id).filter(Boolean));
 const journey=group=>{
  const options=C.options(S,group.id);
  const pair=C.connectionStops(stops,group);
  const from=pair?.[0]||stops.find(stop=>stop.id===group.fromStopId);
  const to=pair?.[1]||stops.find(stop=>stop.id===group.toStopId);
  const surface=(stop,fallback)=>stop?color(stop.location||stop.name)[1]:fallback;
  const selected=options.find(option=>option.id===group.selectedId);
  const representative=selected||options[0];
  const parts=representative?.parts||[];
  const modes=parts.map(part=>part.fields?.mode||U.templates[part.type]?.name||part.type);
  const context=parts.length?`${parts.length} ${parts.length===1?'leg':'legs'} · ${modes.join(' → ')}`:
   `${options.length} ${options.length===1?'option':'options'}`;
  const date=parts.find(part=>part.fields?.startDate)?.fields.startDate||representative?.fields?.startDate||group.startDate;
  const arrival=parts.at(-1)?.fields||representative?.fields||{};
  const via=parts.length===0?representative?.fields?.connections||representative?.fields?.layover||representative?.fields?.layovers:'';
  const legs=selected?.parts?.length?selected.parts.filter(alive):selected?[selected]:[];
  const durations=legs.map(C.duration);
  const travelTime=legs.length&&durations.every(h=>Number.isFinite(h)&&h>0)?durationLabel(durations.reduce((a,b)=>a+b,0))+' in transit':'Travel time unknown';
  const extra=[selected&&!parts.length?selected.fields?.mode||U.templates[selected.type]?.name:'',selected?travelTime:'',arrival.arrivalTime?'Arrive '+arrival.arrivalTime+(arrival.endDate&&arrival.endDate!==date?' · '+shortDate(arrival.endDate):''):'',via?(/^\d+$/.test(String(via))?via+' connection'+(Number(via)===1?'':'s'):'Via '+via):''].filter(Boolean).join(' · ');
  return `<section class="transfer" id="journey-${attr(group.id)}" style="--from:${surface(from,'#152d40')};--to:${surface(to,'#302440')}">
   <details ${planDisclosure('journey-'+group.id,false)}>
    <summary class="plan-summary plan-journey-summary"><span class="plan-summary-title"><strong>${text(group.name)}</strong>${date?`<span class="plan-nights">${text(shortDate(date))}</span>`:''}</span><span class="plan-summary-meta">${text([context,extra].filter(Boolean).join(' · '))}</span>${representative?optButton('Edit','option',`data-id="${attr(representative.id)}" aria-label="Edit ${attr(title(representative))}"`,'small quick-edit'):optButton('Edit','group',`data-id="${attr(group.id)}"`)}</summary>
    <div class="plan-journey-content">${alive(S.options[group.selectedId])?'':allowanceHint(group)}${parts.length?`<ol class="journey-legs">${legRows(representative)}</ol>`:representative?`<p class="journey-lead">${[representative.fields?.departureTime?'Departs '+representative.fields.departureTime:'',extra].filter(Boolean).map(text).join(' · ')}</p>`:''}
    <div class="add-row">${optButton('Edit travel','group',`data-id="${attr(group.id)}"`)}${representative?optButton('Edit flight or travel option','option',`data-id="${attr(representative.id)}"`):''}</div>
    ${options.length===1?`<div class="single-travel-choice" data-group-id="${attr(group.id)}" id="item-${attr(representative.id)}"><span>${group.selectedId===representative.id?'Selected option':'Saved option'}</span><strong>${(()=>{const cost=C.cost(S,representative,fx());return cost.unknown?'Price not added':money(cost.amount)+' group total';})()}</strong><div class="add-row">${optButton('Edit price','option-price',`data-id="${attr(representative.id)}"`)}${group.selectedId===representative.id?optButton('Clear selection','unselect',`data-id="${attr(group.id)}"`):optButton('Select','select',`data-id="${attr(representative.id)}"`)}${optButton('More actions','option-more',`data-id="${attr(representative.id)}"`)}</div></div>`:options.length?`<details><summary>Flight and travel options</summary><div data-group-id="${attr(group.id)}">${options.map(o=>optionCard(o,group)).join('')}</div></details>`:''}${optionEntryActions(group)}</div>
   </details></section>`;
 };
 let body=slots.before.map(journey).join('');
 for(const [i,stop] of stops.entries()){
  body+=stopCard(stop,firstDay,firstDay?stop.id===firstDay.stopId:i===0);
  const next=stops[i+1];
  body+=slots.after[stop.id].map(journey).join('');
  if(next&&!connected.has(stop.id))body+=`<div class="add-row plan-connection-action">${optButton('+ Compare transport to '+text(next.name),'add-connection',`data-from="${stop.id}" data-to="${next.id}"`)}</div>`;
 }
 if(slots.shared.length)body+=`<div class="section-title"><div><h2>Journeys & shared transport</h2><p>Add travel dates or choose itinerary placement in group settings.</p></div></div>${slots.shared.map(journey).join('')}`;
 const guide=gettingStarted(stops);
 if(!stops.length&&!guide)body=empty('Start planning','Add your first stop to build the itinerary.',optButton('+ Add a stop','add-stop','','primary')+optButton('Still researching? Save an idea','add-idea','','quiet'))+body;
 return `<section class="plan-workspace ${planMapOpen?'plan-map-open':''}" aria-labelledby="plan-title">
  <div class="plan-heading"><h2 id="plan-title">Itinerary</h2>${stops.length?optButton('Collapse cities','collapse-cities','','small quiet'):''}<div class="segmented plan-layout-switch" role="group" aria-label="Itinerary layout"><button type="button" data-action="plan-layout" data-layout="list" aria-pressed="${!planMapOpen}" class="${!planMapOpen?'active':''}">List</button><button type="button" data-action="plan-layout" data-layout="map" aria-pressed="${planMapOpen}" class="${planMapOpen?'active':''}"><span class="desktop-map-label">List + map</span><span class="mobile-map-label">Map</span></button></div></div>

  ${guide}${reviewHTML()}${itineraryDateWarningsHTML()}
  <div class="workspace-grid">
   <div class="workspace-body">
    <div class="plan-timeline">${body}</div>
    <div class="add-row">${stops.length?optButton('+ Add stop','add-stop','','primary'):''}${optButton('+ Flight','add-group','data-type="flight"')}${optButton('+ Shared transport','add-group','data-type="transport"')}</div>
    <details class="plan-overview" ${planDisclosure('summary-'+sid)}><summary class="plan-summary">Planning summary</summary>
     <div class="rail">${taskRail()}</div>
    </details>
   </div>
   <aside class="rail itinerary-rail" aria-label="Map and budget">${planMapOpen?mapPanelHTML(true):''}${budgetRail()}${stops.length?planPreview():''}</aside>
  </div>
 </section>`;
}
function ideasEmptyHTML(){return `<div class="section-title"><h2>Saved Ideas</h2></div><div class="empty illustrated-empty"><picture class="brand-empty-art"><source srcset="/static/brand/bear-exploring.svg?v=1" type="image/svg+xml"><img src="/static/brand/bear-exploring.png?v=1" alt="" width="190" height="160" decoding="async"></picture><h3>No saved ideas${ideaScope==='trip'?' for this trip':''}</h3><p>Save a place, stay, or activity to compare later.</p>${optButton('Save your first idea','add-idea','','primary')}${ideaScope==='trip'&&vals(U.ideas).some(alive)?`<div class="add-row">${optButton('Browse all saved ideas','all-ideas')}</div>`:''}${vals(S.options).some(o=>o.archived)?`<div class="add-row">${optButton('Removed options across this trip','unused-toggle')}</div>`:''}</div>`;}
function ideasHTML(){
const all=ideaScope==='all'?vals(U.ideas).filter(alive):tripIdeas();
if(!all.length)return ideasEmptyHTML();
const stops=C.stops(S,sid),route=[...new Set(stops.map(st=>(st.location||st.name||'').trim()).filter(Boolean))];
const known=[...new Set([...route,'Dublin','Galway','Edinburgh','Inverness','Glasgow','Glencoe','London','Stonehenge'])];
const transferPattern=/\b(flight|airline|airport|train|rail|coach|bus|ferry|transfer|transport|car rental|car hire|rental car)\b/i;
const normalize=i=>{
 const raw=(i.location||'').trim(),label=[raw,i.name].join(' ');
 const type=(U.templates[i.type]?.name||i.type||'').toLowerCase();
 const words=raw.toLowerCase().split(/[^a-z]+/).filter(Boolean);
 const matches=known.filter(city=>words.join(' ').includes(city.toLowerCase()));
 const routePair=matches.length>1||/\bto\b|→|–| - /i.test(raw)&&matches.length>0;
 const isTransfer=transferPattern.test(type)||routePair||transferPattern.test(raw)||(/\bto\b|→/i.test(label)&&transferPattern.test(label));
 if(isTransfer)return 'Transfers';
 if(matches.length)return matches[0];
 if(/^ireland$|^scotland$|^england$|^uk$|^united kingdom$/i.test(raw))return 'Regional research';
 return raw||'Location not set';
};
const keys=[...new Set(all.map(normalize))].sort((a,b)=>Number(a==='Location not set')-Number(b==='Location not set')||a.localeCompare(b));
const filtered=all.filter(i=>(!ideaFavorites||i.favorite)&&(!ideaType||i.type===ideaType)&&(!ideaCity||normalize(i)===ideaCity)&&(!ideaStatus||P.ideaOptions(S,sid,i.id).some(o=>P.optionStatuses(S,o,S.groups[o.groupId],fx()).includes(ideaStatus))||(ideaStatus==='Saved'&&!P.ideaOptions(S,sid,i.id).length))&&[i.name,i.location,i.notes,i.website].join(' ').toLowerCase().includes(ideaSearch.toLowerCase())).sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));
const unique=new Map();let duplicateCount=0;
const tidy=v=>String(v||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const quality=i=>(i.website?2:0)+(i.notes?1:0)+(i.image?1:0)+(i.favorite?1:0);
for(const idea of filtered){
 // Same city + type + property name identifies one research idea, regardless of imported URL or notes.
 const key=[tidy(normalize(idea)),tidy(idea.type),tidy(idea.name)].join('|');
 if(!unique.has(key)){unique.set(key,idea);continue;}
 duplicateCount++;
 if(quality(idea)>quality(unique.get(key)))unique.set(key,idea);
}
const ideas=[...unique.values()];
const grouped=new Map();for(const idea of ideas){const city=normalize(idea),type=U.templates[idea.type]?.name||idea.type||'Other';if(!grouped.has(city))grouped.set(city,new Map());const categories=grouped.get(city);if(!categories.has(type))categories.set(type,[]);categories.get(type).push(idea);}
const card=i=>ideaCardHTML(i,normalize(i));
const typeOrder=['Flights','Flight','Transport','Transportation','Train','Rail','Coach','Hotels','Hotel','Accommodation','Castle','Activities','Activity','Excursions','Excursion','Restaurants','Restaurant'];
const rank=t=>{const n=typeOrder.findIndex(x=>x.toLowerCase()===t.toLowerCase());return n<0?999:n;};
const sections=keys.filter(city=>grouped.has(city)).map((city,index)=>{const categories=grouped.get(city),count=[...categories.values()].reduce((n,items)=>n+items.length,0);const blocks=[...categories.entries()].sort((a,b)=>rank(a[0])-rank(b[0])||a[0].localeCompare(b[0])).map(([type,items])=>`<section class="idea-category"><h4>${text(type)} <span>${items.length}</span></h4><div class="${ideaList?'idea-list':'idea-grid'}">${items.sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||'')).map(card).join('')}</div></section>`).join('');return `<details class="idea-city" ${planDisclosure('ideas-'+city,true)} ${colorAttr(city)}><summary><strong>${text(city)}</strong><span>${count} saved · ${categories.size} categories</span></summary><div class="idea-city-content">${blocks}</div></details>`;}).join('');
return `<div class="section-title"><div><h2>${ideaScope==='all'?'All saved ideas':'Ideas for this trip'}</h2><p>${ideaScope==='all'?'Your reusable collection across trips. Use an idea in a plan to add it to this trip.':'Research saved here or used in this trip. Explore All saved ideas to reuse research from elsewhere.'}</p></div>${optButton('+ Save an idea','add-idea','','primary')}</div><div class="toolbar">${select('Idea collection','idea-scope',ideaScope,[['trip','This trip'],['all','All saved ideas']])}<input id="idea-search" aria-label="Search ideas" placeholder="Search ideas, places, notes" value="${attr(ideaSearch)}">${select('City / section','idea-city',ideaCity,[['','All sections'],...keys.map(c=>[c,c])])}${select('Type','idea-filter',ideaType,[['','All types'],...templates()])}${optButton(ideaFavorites?'♥ Favorites':'♡ Favorites','filter-favorites')}${select('Status in this itinerary','idea-status',ideaStatus,[['','All statuses'],['Saved','Saved'],['Selected','Selected'],['Booked','Booked'],['Paid','Paid'],['Part paid','Part paid']])}<div class="segmented" role="group" aria-label="Saved Ideas layout"><button type="button" data-action="idea-layout" data-layout="gallery" aria-pressed="${!ideaList}" class="${!ideaList?'active':''}">Gallery</button><button type="button" data-action="idea-layout" data-layout="list" aria-pressed="${ideaList}" class="${ideaList?'active':''}">List</button></div></div><p class="muted">${ideas.length} matching ideas${duplicateCount?' · '+duplicateCount+' exact duplicates hidden':''}</p>${sections||empty('No matching ideas','Your saved ideas are still here.',optButton('Clear filters','clear-ideas'))}`;
}
function tasksHTML(){
 const tasks=vals(S.tasks).filter(t=>alive(t)&&(!t.scenarioId||t.scenarioId===sid)).sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999')),statuses=[...new Set([...(prefs().taskStatuses||['To do','In progress','Done']),...tasks.map(t=>t.status).filter(Boolean)])].filter(Boolean);
 const open=tasks.filter(t=>t.status!=='Done'),done=tasks.filter(t=>t.status==='Done'),now=today();
 const groups=[['Overdue',open.filter(t=>t.dueDate&&t.dueDate<now)],['Upcoming',open.filter(t=>t.dueDate&&t.dueDate>=now)],['No due date',open.filter(t=>!t.dueDate)]];
 return `<div class="section-title"><div><h2>Planning tasks</h2><p>Whole-trip tasks and tasks for ${text(activeScenario().name)}.</p></div>${optButton(taskBoard?'List view':'Board view','task-layout')}</div>
 <section class="inline-entry"><h3>Add a task</h3><form id="quick-task" class="quick-task">${field('Task','name','','text','required maxlength="160"')}${field('Due date (optional)','dueDate','','date')}${select('Applies to','scenarioId',sid,[['','Whole trip'],[sid,activeScenario().name]])}<button class="primary">Save task</button></form></section>
 ${taskBoard?`<div class="task-board">${statuses.map(status=>`<section class="task-column"><h3>${text(status)}</h3>${tasks.filter(t=>(t.status||statuses[0])===status).map(taskHTML).join('')||'<p class="muted">Nothing here yet.</p>'}</section>`).join('')}</div>`:groups.map(([label,items])=>items.length?`<section class="task-section"><h3>${label}</h3>${items.map(taskHTML).join('')}</section>`:'').join('')+(open.length?'':empty('No open tasks','Add one when you need it.'))+(done.length?`<details class="task-section" ${planDisclosure('completed-tasks',false)}><summary>Done · ${done.length}</summary>${done.map(taskHTML).join('')}</details>`:'')}`;
}
function taskHTML(t){return `<article class="task-card compact-task"><div><button data-action="task" data-id="${attr(t.id)}"><strong>${text(t.name)}</strong></button><small>${text(t.scenarioId?S.scenarios[t.scenarioId]?.name||'Alternative':'Whole trip')}${t.dueDate?' · Due '+text(shortDate(t.dueDate)):''} · ${text(t.status||'To do')}</small></div><div class="add-row">${t.stopId?optButton('Go to '+text(S.stops[t.stopId]?.name||'details'),'jump',`data-id="${attr(t.stopId)}"`,'small quiet'):''}${t.status!=='Done'?optButton('Mark done','task-done',`data-id="${attr(t.id)}"`):''}</div></article>`;}
function durationLabel(hours){const mins=Math.round(hours*60);return Math.floor(mins/60)+'h '+String(mins%60).padStart(2,'0')+'m';}
function compareHTML(){
 const all=scenarios(),baseline=all.find(s=>s.id===compareBaseline)||all.find(s=>s.id===S.meta.activeScenario)||all[0];
 if(!baseline)return empty('No alternatives','Add an alternative to start comparing.',optButton('+ Alternative','new-scenario','','primary'));
 const others=all.filter(s=>s.id!==baseline.id),phone=others.find(s=>s.id===comparePhone)||others[0];
 const compact=matchMedia('(max-width:850px)').matches;
 const plans=[baseline,...(compact&&phone?[phone]:others)].map(s=>P.comparisonPlan(S,U,s.id,fx(),activityOrder));
 const base=plans[0],filter=compareOnly&&plans.length>1;
 const sections=[['overview','Overview'],['route','Route'],['days','Day by day'],['cost','Costs'],['review','To review']];
 const detail=(value,hint='')=>`<strong>${text(value)}</strong>${hint?`<small>${text(hint)}</small>`:''}`;
 const count=(n,unit)=>n+' '+unit+(n===1?'':'s');
 const displayDate=d=>P.validDate(d)?new Date(d+'T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}):'Date open';
 const gap=r=>[r.missing.length?r.missing.length+(r.missing.length===1?' missing price or rate':' missing prices or rates'):'',r.recheck.length?count(r.recheck.length,'quote')+' to recheck':'',r.decisions.length?count(r.decisions.length,'open choice'):''].filter(Boolean).join(' · ');
 const winner=(r,get,label)=>{
  const numbers=plans.map(get);
  if(plans.length<2||numbers.some(n=>n==null)||new Set(numbers).size===1||get(r)!==Math.min(...numbers))return '';
  return `<span class="compare-best">${label}</span>`;
 };
 const delta=(value,reference)=>{
  const precision=new Intl.NumberFormat(undefined,{style:'currency',currency:S.meta.currency||'USD'}).resolvedOptions().maximumFractionDigits;
  const factor=10**precision,amount=(Math.round(value*factor)-Math.round(reference*factor))/factor;
  return money(value)===money(reference)?'Same cost':(amount>0?'+':'−')+money(Math.abs(amount));
 };
 const same=values=>values.every(value=>value===values[0]);
 const row=(label,cells,keys=cells)=>{
  if(filter&&same(keys))return '';
  return `<tr><th scope="row">${text(label)}</th>${cells.map((html,i)=>`<td class="${i?'':'compare-baseline'}">${html||'<span class="muted">—</span>'}</td>`).join('')}</tr>`;
 };
 const metric=(label,render,key)=>row(label,plans.map(render),key&&plans.map(key));
 function listRow(label,lists,headers=plans.map(()=>'')){
  const visible=filter?P.differingItems(lists):lists;
  if(headers===null)headers=visible.map(list=>detail(list.length));
  return row(label,visible.map((items,i)=>headers[i]+items.map(item=>`<div class="compare-line">${text(item)}</div>`).join('')));
 }
 function totals(){
  const partial=plans.some(r=>r.missing.length);
  return metric('Group estimate',r=>detail(money(r.budget.amount),gap(r))+winner(r,p=>p.priceComplete?p.budget.amount:null,'Lowest estimate'))+
   metric(partial?'Known cost difference':'Cost difference',r=>r===base?detail('Baseline'):detail(delta(r.budget.amount,base.budget.amount),
    r.missing.length||base.missing.length?'Excludes missing prices':!r.priceComplete||!base.priceComplete?'Provisional':''),r=>money(r.budget.amount));
 }
 const changes=r=>P.stopChanges(base.stops,r.stops);
 const routeSummary=()=>metric('Route changes',r=>r===base?detail('Reference route'):changes(r).map(line=>`<div class="route-difference">${text(line)}</div>`).join('')||'Same stops and nights',r=>JSON.stringify(changes(r)));
 let body='',note='';
 if(compareSection==='overview'){
  body=totals()+metric('Trip length',r=>detail(r.nights==null?'Nights unknown':count(r.nights,'night'),count(r.schedule.length,'day')+' planned')+winner(r,p=>p.nights,'Fewest nights'))+
   metric('Travel time',r=>detail(r.travel.total?durationLabel(r.travel.total):'Not recorded',r.travelComplete?'':'Incomplete travel times')+winner(r,p=>p.travelComplete?p.travel.total:null,'Least travel'))+
   metric('Longest travel day',r=>r.travel.longest?detail(durationLabel(r.travel.longest.hours),shortDate(r.travel.longest.date)+(r.travelComplete?'':' · Known time only'))+optButton('Show journeys','show-journeys',`data-id="${attr(r.scenario.id)}"`):'Not recorded',r=>JSON.stringify([r.travel.longest,r.travelComplete]))+
   metric('Lodging changes',r=>r.nights==null?'Unknown':detail(Math.max(0,r.stops.filter(st=>st.nights>0).length-1),'Based on overnight stops'))+
   routeSummary()+metric('Other alerts',r=>detail(count(r.warnings.length,'alert')));
  if(plans.some(r=>!r.priceComplete||!r.travelComplete))note='Cost and travel highlights appear only when all visible plans have comparable figures.';
 }else if(compareSection==='route'){
  body=routeSummary();
  for(let i=0;i<Math.max(...plans.map(r=>r.stops.length));i++){
   body+=metric('Stop '+(i+1),r=>{
    const st=r.stops[i];
    return st?detail(st.name,[st.startDate&&displayDate(st.startDate),st.nights==null?'Nights unknown':count(Number(st.nights),'night')].filter(Boolean).join(' · ')):'';
   });
  }
  body+=listRow('Selected stays',plans.map(r=>r.stays))+listRow('Selected journeys',plans.map(r=>r.journeys));
 }else if(compareSection==='days'){
  note='Days line up by itinerary order. See Route for journeys outside the planned days.';
  for(let i=0;i<Math.max(...plans.map(r=>r.schedule.length));i++){
   const days=plans.map(r=>r.schedule[i]);
   body+=listRow('Day '+(i+1),days.map(d=>d?[...d.connections,...d.activities,...d.overnight]:[]),days.map(d=>d?detail(d.city,[displayDate(d.date),d.title].filter(Boolean).join(' · ')):''));
  }
 }else if(compareSection==='cost'){
  note='Group costs in '+S.meta.currency+'. Differences use the selected baseline and exclude unknown amounts.';
  body=totals();
  const categories=[...new Set(plans.flatMap(r=>r.categories.map(c=>c.label)))].sort();
  for(const label of categories){
   const values=plans.map(r=>r.categories.find(c=>c.label===label));
   const items=plans.map(r=>(r.items.get(label)||[]).map(item=>item.name+' · '+(item.unknown?'Price or rate missing':money(item.amount))+(item.provisional?' · Recheck':'')));
   const shown=filter?P.differingItems(items):items;
   body+=row(label,values.map((c,i)=>{
    const value=c?.amount||0,change=delta(value,values[0]?.amount||0);
    const hint=[i&&change!=='Same cost'?change:'',c?.unknown?'Incomplete':''].filter(Boolean).join(' · ');
    return detail(money(value),hint)+(shown[i].length?`<details><summary>${count(shown[i].length,'item')}</summary>${shown[i].map(v=>`<div class="compare-line">${text(v)}</div>`).join('')}</details>`:'');
   }));
  }
 }else{
  note=filter?'Counts include only the differences shown.':'Open a plan to update its choices or prices. Reviewing alternatives leaves the active itinerary unchanged.';
  for(const [key,label] of [['missing','Missing prices or rates'],['decisions','Open choices'],['recheck','Quotes to recheck'],['warnings','Other alerts']]){
   const lists=plans.map(r=>r[key]);
   body+=listRow(label,lists,null);
  }
 }
 const actions=metric('Actions',r=>{
  const id=attr(r.scenario.id),data=`data-id="${id}"`;
  return `<div class="add-row">${optButton('Open plan','compare-open',data)}${r.scenario.id!==S.meta.activeScenario?optButton('Make active','activate-scenario',data):''}${optButton('Duplicate','duplicate-scenario',data)}</div>`;
 },r=>r.scenario.id);
 return `<section class="compare-panel">
 <div class="section-title"><div><h2>Compare itineraries</h2><p>${others.length?'Changing the baseline keeps your active plan intact.':'Duplicate this plan to try a different route or budget.'}</p></div>
 <div class="header-actions">${optButton('Preview trip summary','trip-summary')}${optButton('+ Alternative','new-scenario','','primary')}</div></div>
 <div class="compare-controls">${select('Compare against','compare-baseline',baseline.id,all.map(s=>[s.id,s.name]))}
 ${compact&&phone?select('Compare with','compare-phone',phone.id,others.map(s=>[s.id,s.name])):''}
 ${others.length?`<label class="compare-toggle"><input type="checkbox" id="different-only" ${filter?'checked':''}> Show differences only</label>`:''}</div>
 <div class="compare-switch" role="group" aria-label="Comparison view">${sections.map(([key,label])=>optButton(label,'compare-section',`data-id="${key}" aria-pressed="${compareSection===key}"`)).join('')}</div>
 ${note?`<p class="compare-note">${text(note)}</p>`:''}
 <div class="table-wrap ux-compare"><table aria-label="${sections.find(([key])=>key===compareSection)[1]}" style="--columns:${plans.length}">
 <thead><tr><th scope="col">${text(sections.find(([key])=>key===compareSection)[1])}</th>${plans.map((r,i)=>`<th scope="col" class="${i?'':'compare-baseline'}"><span>${text(r.scenario.name)}</span><small>${[i?'':'Baseline',r.scenario.id===S.meta.activeScenario?'Active travel plan':''].filter(Boolean).join(' · ')}</small></th>`).join('')}</tr></thead>
 <tbody>${body||`<tr><td class="compare-empty" colspan="${plans.length+1}">${filter?'No differences in this view.':'No entries in this view yet.'}</td></tr>`}${actions}</tbody></table></div></section>`;
}

function bookingCard(b){const payments=vals(S.payments).filter(p=>alive(p)&&p.bookingId===b.id),paid=payments.reduce((n,p)=>n+(p.refund?-1:1)*Number(p.baseAmount||0),0),estimate=C.exchange(C.quoteTotal(b.quote),b.quote?.currency||S.meta.currency,S.meta.currency,fx());return `<article class="booking-card"><div class="row"><h3>${text(b.name)}</h3><span class="badge ${b.canceled?'':'booked'}">${b.canceled?'Canceled':'Booked'}</span></div><p class="muted">${text(dateSpan(b.fields?.startDate,b.fields?.endDate))}${b.reference?' · Reference '+text(b.reference):''}</p><div class="row"><span>Paid ${money(paid)}${estimate!==null?' · Estimated balance '+money(Math.max(0,estimate-paid)):''}</span>${b.balanceDue?`<span class="muted">Due ${text(b.balanceDue)}</span>`:''}</div>${b.cancellationDate?`<p class="muted">Cancel by ${text(shortDate(b.cancellationDate))}</p>`:''}${b.cancellation?`<p class="muted">Cancellation: ${text(b.cancellation)}</p>`:''}<div class="file-list">${(b.attachments||[]).map(f=>`<a href="${attr(f.url)}" download>${text(f.name)} ↗</a>`).join('')}</div><div class="add-row">${optButton('Reservation details','booking',`data-id="${b.id}"`)}${optButton('+ Payment / refund','payment',`data-booking="${b.id}"`)}</div></article>`;}
function reservationSummary(b){
 const payments=vals(S.payments).filter(p=>alive(p)&&p.bookingId===b.id);
 const paid=payments.reduce((n,p)=>n+(p.refund?-1:1)*Number(p.baseAmount||0),0);
 const estimate=C.exchange(C.quoteTotal(b.quote),b.quote?.currency||S.meta.currency,S.meta.currency,fx());
 return {b,paid,balance:estimate==null?null:Math.max(0,estimate-paid)};
}
let reservationSearch='',reservationFilter='all';
function reservationRows(){
 const records=vals(S.bookings).filter(alive).map(reservationSummary).sort((a,b)=>(a.b.fields?.startDate||'9999').localeCompare(b.b.fields?.startDate||'9999'));
 return records.filter(({b,balance})=>(reservationFilter==='canceled'?b.canceled:!b.canceled&&(reservationFilter==='all'||balance>0))&&[b.name,b.reference,b.fields?.address,b.fields?.location].join(' ').toLowerCase().includes(reservationSearch.toLowerCase()));
}
function reservationHTML(){
 const records=vals(S.bookings).filter(b=>alive(b)&&!b.canceled).map(reservationSummary);
 const deadlines=records.flatMap(({b,balance})=>[[b.cancellationDate,'Cancellation deadline'],[balance!==0?b.balanceDue:null,balance==null?'Balance due':'Pay '+money(balance)]].filter(([d])=>P.validDate(d)).map(([date,label])=>({b,date,label}))).sort((a,b)=>a.date.localeCompare(b.date));
 return `<div class="section-title"><h2>Reservations</h2>${optButton('+ Reservation','new-reservation','','primary')}</div><p class="muted">Actual bookings across your trip and its alternatives.</p>
 <div class="reservation-layout"><section><div class="toolbar reservation-toolbar"><label>Search<input type="search" id="reservation-search" value="${attr(reservationSearch)}" placeholder="Name or confirmation"></label><label>Show<select id="reservation-filter">${[['all','All active'],['due','Balance due'],['canceled','Canceled']].map(([id,label])=>`<option value="${id}" ${reservationFilter===id?'selected':''}>${label}</option>`).join('')}</select></label></div>
 <div class="reservation-stats"><div><small>Booked</small><strong>${records.length}</strong></div><div><small>Paid · ${text(S.meta.currency)}</small><strong>${money(records.reduce((a,x)=>a+x.paid,0))}</strong></div><div><small>Known balance · ${text(S.meta.currency)}</small><strong>${money(records.reduce((a,x)=>a+(x.balance||0),0))}</strong>${records.some(x=>x.balance==null)?'<small>Some totals or rates missing</small>':''}</div></div>
 <h3>Trip order</h3><div id="reservation-list">${reservationRows().map(({b})=>bookingCard(b)).join('')||'<p class="muted">No matching reservations.</p>'}</div></section>
 <aside class="reservation-deadlines"><h3>Key dates</h3>${deadlines.map(({b,date,label})=>`<button class="date-entry" data-action="booking" data-id="${attr(b.id)}"><time datetime="${attr(date)}">${text(shortDate(date))}</time><span><strong>${text(b.name)}</strong><small>${text(label)}</small></span> →</button>`).join('')||'<p class="muted">No payment or cancellation dates recorded.</p>'}<p class="muted">Confirm deadlines and local cutoff times with the provider.</p>${optButton('Open budget','view','data-view="budget"')}</aside></div>`;
}
function wireReservations(){
 const list=()=>{document.getElementById('reservation-list').innerHTML=reservationRows().map(({b})=>bookingCard(b)).join('')||'<p class="muted">No matching reservations.</p>'};
 document.getElementById('reservation-search').oninput=e=>{reservationSearch=e.target.value;list()};
 document.getElementById('reservation-filter').onchange=e=>{reservationFilter=e.target.value;list()};
}
function emptyFlight(g){
 return alive(g)&&g.scenarioId===sid&&g.type==='flight'&&!C.options(S,g.id).length;
}
function flightAction(g){
 return emptyFlight(g)?optButton('Record flight reservation','reserve-flight',`data-id="${attr(g.id)}"`):'';
}
function linkFlight(g,next,changes){
 if(!emptyFlight(g))throw Error('Flight options changed. Reopen Reservations to choose an option.');
 if(next.quote.amount==null||next.quote.amount<0)throw Error('Enter the actual group fare.');
 const idea={id:uid(),name:next.name,type:'flight',website:'',location:'',notes:'',originTripId:tid,createdAt:new Date().toISOString(),favorite:false,archived:false};
 const o=newIdeaOption(idea,g,next.fields);
 o.bookingId=next.id;
 o.quote={...o.quote,...next.quote,checkedAt:idea.createdAt};
 next.optionId=o.id;
 changes.push(['ideas',idea.id,idea,'user'],['options',o.id,o],['groups',g.id,{...g,selectedId:o.id}]);
}
function startReservation(){
 const flights=C.groups(S,sid).filter(emptyFlight);
 const options=C.groups(S,sid).flatMap(g=>C.options(S,g.id)).filter(o=>!C.booking(S,o));
 if(!options.length&&!flights.length)return openBooking();
 showEditor('Record a reservation',`<form id="reservation-choice"><label>Link to a planned option<select name="choice"><option value="">Standalone reservation</option>${flights.map(g=>`<option value="flight:${attr(g.id)}">Flight · ${text(g.name)} (use existing group)</option>`).join("")}${options.map(o=>`<option value="${attr(o.id)}">${text(title(o))}</option>`).join('')}</select></label><p class="muted">Link to a planned option to include the actual cost in its itinerary and budget. Standalone reservations can be reviewed from this trip’s reservation list.</p><button class="primary">Continue</button></form>`);
 editor.querySelector('form').onsubmit=e=>{e.preventDefault();const id=e.target.elements.choice.value;if(id.startsWith("flight:"))return openBooking(null,null,null,S.groups[id.slice(7)]);openBooking(null,id||null)}
}
function editorialOverview(){
 const stops=C.stops(S,sid);
 return `<section class="editorial-overview"><div class="section-title"><h2>Trip overview</h2>${optButton('Itinerary →','view','data-view="plan"')}</div>
 <div class="overview-route">${stops.map((stop,i)=>`<button class="overview-stop" data-action="overview-stop" data-id="${attr(stop.id)}"><small>${String(i+1).padStart(2,'0')}</small><strong>${text(stop.name)}</strong><span>${text(dateSpan(stop.startDate,stop.startDate?C.datePlus(stop.startDate,stop.nights):null))} · ${Number(stop.nights||0)} nights</span></button>`).join('')||'<p class="muted">Your route is open. Add a stop to begin.</p>'}</div>
 <div class="editorial-columns"><div>${planPreview()}${reviewHTML()}</div><aside>${budgetRail()}${taskRail()}</aside></div></section>`;
}
function editorialOptions(kind){
 const groups=C.groups(S,sid),stops=C.stops(S,sid);
 const isStay=g=>['hotel','castle','accommodation'].includes(g.type);
 const isTransport=g=>['flight','transport'].includes(g.type);
 const want=kind==='stays'?isStay:isTransport;
 const section=(label,items,action='')=>`<section class="editorial-city"><div class="city-days-heading"><h3>${text(label)}</h3>${action}</div>${items.map(g=>groupCard(g,null,kind,true)).join('')||'<p class="muted">No options added yet.</p>'}</section>`;
 return `<section class="editorial-options"><div class="section-title"><h2>${kind==='stays'?'Stays':'Transport'}</h2></div>${kind==='transport'?section('Connections',groups.filter(g=>want(g)&&!g.stopId),optButton('+ Flight','add-group','data-type="flight"')+optButton('+ Transport','add-group','data-type="transport"')):''}${stops.map(st=>section(st.name,groups.filter(g=>want(g)&&g.stopId===st.id),kind==='stays'?optButton('+ Accommodation','new-stay',`data-stop="${attr(st.id)}" data-type="hotel"`):optButton('+ Local transport','add-group',`data-stop="${attr(st.id)}" data-type="transport"`))).join('')||'<p class="muted">Add destinations in the itinerary first.</p>'}</section>`;
}

let budgetTrial=null;
function trialBudgetGroups(){
 const groups={...S.groups};
 for(const [id,selectedId] of Object.entries(budgetTrial.choices)){
  const group=groups[id];
  if(alive(group)&&group.scenarioId===sid&&(!selectedId||C.options(S,id).some(option=>option.id===selectedId)))groups[id]={...group,selectedId};
 }
 return groups;
}
function quoteWarnings(state,estimate){
 const unpriced=unpricedActivities(state);
 if(!estimate.unknown&&!estimate.provisional&&!unpriced.length)return '';
 const items=[],seen=new Set();
 for(const g of C.groups(state,sid)){
  const o=state.options[g.selectedId];if(!alive(o))continue;
  const cost=C.cost(state,o,fx(),seen);
  if(cost.unknown||cost.provisional)items.push(`<li>${budgetTrial?text(g.name)+' · '+text(title(o)):optButton(text(g.name)+' · '+text(title(o)),'option',`data-id="${attr(o.id)}"`)} — ${[cost.unknown?'missing price or rate':'',cost.provisional?'recheck dates or details':''].filter(Boolean).join(', ')}</li>`);
 }
 for(const e of vals(state.expenses).filter(e=>alive(e)&&e.scenarioId===sid&&!e.coveredByAllowance)){
  if(C.cost(state,{id:e.id,expenseId:e.id,quote:{amount:e.amount,currency:e.currency||state.meta.currency,basis:'total'}},fx()).unknown){
   const name=text(e.name||e.category||'Expense');
   items.push(`<li>${budgetTrial?name:optButton(name,'expense',`data-id="${attr(e.id)}"`)} — missing price or rate</li>`);
  }
 }
 for(const a of unpriced){
  const label=text(a.name||'Activity');
  items.push(`<li>${budgetTrial?label:optButton(label,'activity',`data-id="${attr(a.id)}"`)} — no price recorded. Enter 0 if free.</li>`);
 }
 return `<details class="pg-warning"><summary>${estimate.unknown||unpriced.length?'Incomplete estimate. Unknown amounts are excluded.':'Review provisional quotes included in this total.'}</summary><ul>${items.join('')}</ul></details>`;
}
function budgetSummary(){
 const sc=activeScenario();
 const state=budgetTrial?{...S,groups:trialBudgetGroups(),scenarios:{...S.scenarios,[sid]:{...sc,foodAllowance:budgetTrial.food??sc.foodAllowance}}}:S;
 const estimate=C.budget(state,sid,fx());
 const total=estimate.amount+(budgetTrial?.extras.reduce((sum,item)=>sum+item.amount,0)||0);
 const scale=10**new Intl.NumberFormat(undefined,{style:'currency',currency:S.meta.currency||'USD'}).resolvedOptions().maximumFractionDigits;
 const remaining=(Math.round(Number(sc.budget||0)*scale)-Math.round(total*scale))/scale;
 return `<div class="playground-summary"><div><small>ESTIMATED TRIP TOTAL</small><strong>${money(total)}</strong></div><div><small>PAID SO FAR</small><strong>${money(estimate.paid)}</strong><small>Included in the trip total</small></div><div><small>ROOM LEFT · ${text(money(sc.budget||0))} CEILING</small><strong class="${remaining<0?'negative':''}">${money(remaining)}</strong></div></div>
 ${quoteWarnings(state,estimate)}`;
}
function applyBudgetTrial(){
 if(!budgetTrial)return;
 const changes=[];
 const groups=trialBudgetGroups();
 for(const id of Object.keys(budgetTrial.choices)){
  if(groups[id]!==S.groups[id])changes.push(['groups',id,groups[id]]);
 }
 const sc=activeScenario();
 if(budgetTrial.food!==null)changes.push(['scenarios',sid,{...sc,foodAllowance:budgetTrial.food}]);
 addChanges(changes,'Apply budget changes');
 budgetTrial=null;
 render();
}
function allowanceMessage(g,groups=S.groups){
 const impact=C.allowanceImpact({...S,groups},g,fx());
 if(!impact)return '';
 const fmt=value=>new Intl.NumberFormat(undefined,{style:'currency',currency:S.meta.currency}).format(value);
 const amount=fmt(impact.allowance);
 if(!impact.selected)return `The ${amount} allowance counts until you select an option.`;
 const change=impact.delta===null?'Price or exchange rate needed to compare totals.':
  impact.delta===0?'Trip total unchanged.':`Trip total ${fmt(Math.abs(impact.delta))} ${impact.delta>0?'higher':'lower'} than with the allowance.`;
 return `The selected option replaces the ${amount} allowance. ${change}`;
}
function allowanceHint(g,groups=S.groups){
 return g.allowance==null?'':`<p class="allowance-hint" data-allowance-for="${attr(g.id)}">${text(allowanceMessage(g,groups))}</p>`;
}
function budgetHTML(){
 const sc=activeScenario(),groups=budgetTrial?trialBudgetGroups():S.groups;
 const budgetEntries=C.groups(S,sid).flatMap(g=>{
  const opts=C.options(S,g.id);
  if(!opts.length&&g.allowance==null)return [];
  const selected=opts.find(option=>option.id===groups[g.id].selectedId)?.id||'';
  const fallback=g.allowance!=null?'Use allowance · '+money(g.allowance):'No option selected';
  const choices=[['',fallback],...opts.map(o=>[o.id,title(o)+' · '+(C.quoteTotal(o.quote)==null?'Quote needed':money(C.quoteTotal(o.quote),o.quote?.currency||S.meta.currency))])];
  const choiceId='budget-choice-'+attr(g.id);
  const control=budgetTrial
   ?`<label for="${choiceId}">${text(g.name)}</label><select id="${choiceId}" data-budget-choice="${attr(g.id)}">${choices.map(([id,label])=>`<option value="${attr(id)}" ${id===selected?'selected':''}>${text(label)}</option>`).join('')}</select>`
   :`<label>${text(g.name)}</label><strong>${text(choices.find(([id])=>id===selected)[1])}</strong>`;
  return [{group:g,html:`<div class="budget-choice">${control}${allowanceHint(groups[g.id],groups)}</div>`}];
 });
 const stops=C.stops(S,sid),stopName=id=>S.stops[id]?.name||S.stops[id]?.location||'',buckets=new Map();
 const typeName=t=>({hotel:'Accommodation',accommodation:'Accommodation',flight:'Flights',transport:'Transport',activity:'Activities',experience:'Activities',food:'Food',dining:'Food'}[String(t||'').toLowerCase()]||String(t||'Other').replace(/^./,c=>c.toUpperCase()));
 for(const entry of budgetEntries){const g=entry.group,route=g.fromStopId||g.toStopId,from=stopName(g.fromStopId),to=stopName(g.toStopId);let location=route?[from||'Departure',to||'Arrival'].join(' → '):stopName(g.stopId);if(!location){const match=stops.find(st=>g.name.toLowerCase().includes(st.name.toLowerCase()));location=match?.name||'Trip-wide';}const key=location,kind=typeName(g.type);if(!buckets.has(key))buckets.set(key,new Map());const types=buckets.get(key);if(!types.has(kind))types.set(kind,[]);types.get(kind).push(entry);}
 const categoryTotals=P.budgetCategories(S,sid,fx());
 const cityOrder=stops.map(st=>st.name);const ordered=[...buckets.entries()].sort((a,b)=>{const rank=x=>{const i=cityOrder.indexOf(x);if(i>=0)return i;const first=x.split(' → ')[0],j=cityOrder.indexOf(first);return j>=0?j+.5:999;};return rank(a[0])-rank(b[0]);});
 const selectors=ordered.map(([location,types])=>`<section class="budget-city" ${colorAttr(location.split(' → ')[0])}><h3>${text(location)}</h3><div class="budget-types">${[...types.entries()].map(([kind,entries])=>`<div class="budget-type"><h4>${text(kind)}</h4><div class="budget-choice-list">${entries.map(e=>e.html).join('')}</div>${budgetTrial?'':`<div class="budget-category-actions">${optButton('Add option','add-option',`data-group="${attr(entries[0].group.id)}"`)}${optButton('Use saved idea','pick-idea',`data-group="${attr(entries[0].group.id)}"`)}</div>`}</div>`).join('')}</div></section>`).join('');
 return `<div class="section-title"><div><h2>Budget</h2>${budgetTrial?'<p>Preview only. Apply saves option choices and food. Discard leaves your itinerary unchanged.</p>':''}</div><div class="header-actions">${budgetTrial?optButton('Discard','budget-discard')+optButton('Apply to itinerary','budget-apply','','primary'):optButton('Try changes','budget-start')}</div></div>
 <div id="budget-summary" aria-live="polite">${budgetSummary()}</div>
 <section class="playground-panel budget-categories"><h3>${budgetTrial?'Saved category totals':'Category totals'}</h3><div class="budget-category-grid">${categoryTotals.filter(c=>c.label!=='Food').map(c=>`<div><span>${text(c.label)}</span><strong>${money(c.amount)}</strong>${c.unknown?'<small>Incomplete</small>':''}</div>`).join('')}</div>
 <section class="playground-panel budget-food"><div class="playground-heading"><div><h2>Food</h2><p>Food category total: <strong>${money(categoryTotals.find(c=>c.label==='Food')?.amount||0)}</strong>. The allowance is for everyone on this itinerary.</p></div><form id="budget-food-form"><label>Food budget (${text(S.meta.currency)})<input id="budget-food-input" type="number" min="0" max="1000000000" step="any" required value="${attr(budgetTrial?.food??sc.foodAllowance??0)}"></label>${budgetTrial?'':`<div class="add-row"><button class="primary">Save food allowance</button></div>`}</form></div></section></section>
 <section class="playground-panel"><div class="playground-heading"><div><h2>${budgetTrial?'Compare options':'Itinerary costs'}</h2>${budgetTrial?'<p>Apply to itinerary saves your option choices and food allowance.</p>':''}</div></div>${selectors||'<p>No options yet.</p>'}</section>
 ${budgetTrial?`<section class="playground-panel"><h2>Try additional costs or savings</h2><p>These temporary adjustments are cleared when you apply itinerary choices or discard the preview.</p><form id="budget-trial-form" class="playground-whatif"><label>What would change?<input name="name" required maxlength="160" placeholder="Extra castle tour"></label><label>Difference (${text(S.meta.currency)})<input name="amount" type="number" step="0.01" required placeholder="150 or -75"></label><button type="submit" class="primary">Add what-if</button></form><div class="playground-extras">${budgetTrial.extras.map((e,i)=>`<div class="pg-extra"><span>${text(e.name)}</span><strong>${money(e.amount)}</strong>${optButton('Edit','budget-edit-extra',`data-index="${i}"`)}${optButton('Remove','budget-remove-extra',`data-index="${i}"`)}</div>`).join('')}</div></section>`:''}`;
}
function wireBudget(){
 const foodForm=document.getElementById('budget-food-form'),food=document.getElementById('budget-food-input');
 foodForm.onsubmit=e=>{
  e.preventDefault();
  if(budgetTrial)return;
  editEntity('scenarios',sid,{foodAllowance:food.valueAsNumber},'trip','Edit food allowance');
  render();
 };
 if(!budgetTrial)return;
 const updateSummary=()=>{document.getElementById('budget-summary').innerHTML=budgetSummary();};
 food.oninput=()=>{
  const valid=food.validity.valid;
  app.querySelector('[data-action="budget-apply"]').disabled=!valid;
  if(!valid)return;
  budgetTrial.food=food.valueAsNumber;
  updateSummary();
 };
 const form=document.getElementById('budget-trial-form');
 form.onsubmit=e=>{e.preventDefault();const d=new FormData(form),amount=Number(d.get('amount')),name=String(d.get('name')||'').trim();if(!name||!Number.isFinite(amount))return;budgetTrial.extras.push({name,amount});render();};
 for(const el of document.querySelectorAll('[data-budget-choice]'))el.onchange=()=>{budgetTrial.choices[el.dataset.budgetChoice]=el.value||null;updateSummary();
  const groups=trialBudgetGroups();
  for(const hint of app.querySelectorAll('.budget-choice [data-allowance-for]'))
   hint.textContent=allowanceMessage(groups[hint.dataset.allowanceFor],groups);
 };
}
function reimbursementHTML(){const people={...S.travelers,...S.households},paid={};for(const p of vals(S.payments).filter(alive))paid[p.payerId]=(paid[p.payerId]||0)+(p.refund?-1:1)*Number(p.baseAmount||0);return `<h3>Who paid & reimbursements</h3><p class="muted" style="margin:10px 0">Cost shares are separate from who paid. Reimbursements do not increase the trip cost.</p><div class="table-wrap"><table><thead><tr><th>Traveler / household</th><th>Paid to providers</th><th>Allocated share</th></tr></thead><tbody>${vals(people).filter(alive).map(p=>{let share=0;for(const booking of vals(S.bookings).filter(x=>!x.canceled)){const amount=C.exchange(C.quoteTotal(booking.quote),booking.quote?.currency,S.meta.currency,fx());share+=(amount||0)*Number(booking.allocations?.[p.id]||0)/100;}for(const exp of vals(S.expenses).filter(x=>alive(x)&&x.scenarioId===sid))share+=(C.exchange(exp.amount,exp.currency,S.meta.currency,fx())||0)*Number(exp.allocations?.[p.id]||0)/100;return `<tr><td>${text(p.name)}</td><td>${money(paid[p.id]||0)}</td><td>${money(share)}</td></tr>`;}).join('')}</tbody></table></div>${optButton('+ Record reimbursement','reimbursement')}<div class="file-list">${vals(S.reimbursements).filter(alive).map(r=>`<p class="muted">${text(people[r.fromId]?.name||'Traveler')} → ${text(people[r.toId]?.name||'Traveler')} · ${money(r.amount,r.currency)} · ${text(r.date)}</p>`).join('')}</div>`;}
function travelHTML(){
 const now=new Date(),localClock=zone=>{try{return new Intl.DateTimeFormat('en-GB',{timeZone:zone||undefined,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);}catch(_){return new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);}},selected=C.groups(S,sid).map(g=>S.options[g.selectedId]).filter(alive),isStay=o=>['hotel','accommodation','castle'].includes(o.type);
 const dates=new Map(),get=(date)=>{if(!P.validDate(date))return null;if(!dates.has(date))dates.set(date,{date,days:[],events:[],stays:[]});return dates.get(date);};
 for(const d of vals(S.days).filter(d=>alive(d)&&d.scenarioId===sid)){const entry=get(dayDate(d));if(!entry)continue;entry.days.push(d);
  for(const a of vals(S.activities).filter(a=>alive(a)&&a.dayId===d.id))entry.events.push({name:a.name||U.ideas[a.ideaId]?.name,time:a.time,timeBlock:a.timeBlock,address:U.ideas[a.ideaId]?.location,optionId:a.optionId,activity:a,zone:regionTime(S.stops[d.stopId])});
 }
 for(const o of selected){
  const bk=C.booking(S,o),f={...o.fields,...bk?.fields},idea=U.ideas[o.ideaId],address=f.address||idea?.location,group=S.groups[o.groupId],name=title(o);
  if(isStay(o)){
   if(P.validDate(f.startDate)&&P.validDate(f.endDate)){
    const span=C.dayNumber(f.endDate)-C.dayNumber(f.startDate);
    for(let n=0;n<Math.min(366,span);n++){const night=C.datePlus(f.startDate,n);const stay=P.lodgingForNight(S,o,night);if(stay)get(night)?.stays.push({o,bk,stay,address,time:f.checkIn||f.checkInTime});}
    const checkout=f.checkOutTime||f.checkoutTime||f.checkOut;
    if(checkout)get(f.endDate)?.events.push({name:'Check out · '+name,time:checkout,booking:bk,confirmed:o.confirmed,address,zone:regionTime(S.stops[group?.stopId]),kind:'Checkout'});
   }
   continue;
  }
  if(['flight','transport'].includes(o.type)){
   for(const leg of o.parts?.length?o.parts.filter(alive):[o]){
    const f2={...leg.fields,...C.booking(S,leg)?.fields};
    get(f2.startDate||f.startDate||group?.startDate)?.events.push({name:f2.origin&&f2.destination?f2.origin+' → '+f2.destination:leg.name||name,time:f2.departureTime,booking:C.booking(S,leg)||bk,confirmed:leg.confirmed||o.confirmed,address:f2.pickup||address,zone:f2.originZone||regionTime(S.stops[group?.fromStopId]),kind:f2.mode||'Departure'});
   }
  }else if(!C.scheduledActivity(S,o)){
   get(f.startDate)?.events.push({name,time:f.startTime,timeBlock:f.timeBlock,booking:bk,confirmed:o.confirmed,address,zone:regionTime(S.stops[group?.stopId]),kind:'Planned'});
  }
 }
 const all=[...dates.values()].sort((a,b)=>a.date.localeCompare(b.date));
 const first=all[0],firstClock=first?.days[0]?regionTime(S.stops[first.days[0].stopId]):first?.events.find(e=>e.zone)?.zone;
 const before=first&&first.date>localDate(now,firstClock),mode=travelWhole===true?'whole':travelWhole==='upcoming'?'upcoming':travelWhole===false?'today':before?'upcoming':'today';
 const near=all.filter(d=>d.date>=localDate(now,d.days[0]?regionTime(S.stops[d.days[0].stopId]):d.events.find(e=>e.zone)?.zone));
 const shown=mode==='whole'?all:mode==='upcoming'?near.slice(0,3):near.filter(d=>d.date===localDate(now,d.days[0]?regionTime(S.stops[d.days[0].stopId]):d.events.find(e=>e.zone)?.zone));
 const timeKey=e=>{const m=String(e.time||'').match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);if(m){let h=Number(m[1]);if(m[3])h=h%12+(m[3].toUpperCase()==='PM'?12:0);return h*60+Number(m[2]);}const time=(prefs().timeBlocks||[]).find(b=>b.name===e.timeBlock)?.start;return time&&/^\d\d:\d\d$/.test(time)?Number(time.slice(0,2))*60+Number(time.slice(3)):2000;};
 all.forEach(d=>d.events.sort((a,b)=>timeKey(a)-timeKey(b)));
 const futureEvents=near.flatMap(d=>[...d.events,...d.stays.filter(x=>x.stay.night===1&&x.time).map(x=>({name:'Check in · '+title(x.o),time:x.time,booking:x.bk,address:x.address,kind:'Accommodation',zone:regionTime(S.stops[S.groups[x.o.groupId]?.stopId])}))].filter(e=>{const local=localDate(now,e.zone);if(local>d.date)return false;return local<d.date||timeKey(e)>=timeKey({time:localClock(e.zone)});}).sort((a,b)=>timeKey(a)-timeKey(b)).map(e=>({...e,date:d.date})));
 const actions=(address,bk,confirmed=false)=>`<div class="add-row"><span>${bk?'Booked':confirmed?'Confirmed':'No reservation linked'}</span>${bk?optButton('Open reservation','booking',`data-id="${attr(bk.id)}"`):''}${address?optButton('Copy address','copy-address',`data-address="${attr(address)}"`):''}</div>`;
 const next=mode!=='whole'?futureEvents[0]:null;
 const relevant=new Set(selected.flatMap(o=>[o.bookingId,...(o.parts||[]).filter(alive).map(part=>part.bookingId)]).filter(Boolean));
 const reservations=vals(S.bookings).filter(b=>!b.canceled);
 const others=reservations.filter(b=>!relevant.has(b.id));
 return `<div class="travel-hero"><div><span class="eyebrow">${text(activeScenario().name)}</span><h2>${mode==='whole'?'Whole trip':mode==='upcoming'?'Upcoming':'Today · '+text(shortDate(today()))}</h2><p class="muted">Times are local to each stop.</p></div><div class="segmented" aria-label="Travel view">${[['Upcoming','travel-upcoming','upcoming'],['Today','travel-today','today'],['Whole trip','travel-whole','whole']].map(([label,action,key])=>optButton(label,action,`aria-pressed="${mode===key}"`,mode===key?'active':'')).join('')}</div></div>
 ${next?`<section class="travel-next"><span class="eyebrow">Next up · ${text(shortDate(next.date))}</span><h3>${text(next.name)}</h3><p>${text([next.time||next.timeBlock,next.address].filter(Boolean).join(' · '))}</p>${actions(next.address,next.booking||C.booking(S,S.options[next.optionId]||{}),next.activity?.confirmed||next.confirmed)}</section>`:''}
 ${shown.length?shown.map(d=>`<section class="stop travel-day" ${colorAttr(S.stops[d.days[0]?.stopId]?.location)}><header class="stop-header"><h2>${text(shortDate(d.date))} · ${text(d.days.map(row=>S.stops[row.stopId]?.name||row.title).filter(Boolean).join(' / ')||'Travel day')}</h2></header><h3>Day plan</h3>${d.events.map(e=>`<article class="travel-item"><h4>${text(e.time||e.timeBlock||'Anytime')} · ${text(e.name)}</h4>${e.address?`<p class="muted">${text(e.address)}</p>`:''}${e.activity?notesHTML(e.activity):''}${actions(e.address,e.booking||(e.optionId&&S.options[e.optionId]&&C.booking(S,S.options[e.optionId])),e.activity?.confirmed||e.confirmed)}</article>`).join('')||'<p class="muted">Nothing timed for this day.</p>'}
 <section class="tonight"><h3>Where you’re staying tonight</h3>${d.stays.map(({o,bk,stay,address,time})=>`<article class="travel-item stay-night"><h4>${text(title(o))}</h4><p>Night ${stay.night} of ${stay.nights}${stay.night>1?' · Same stay':time?' · Check in '+text(time):''}</p>${address?`<p class="muted">${text(address)}</p>`:''}${actions(address,bk,o.confirmed)}</article>`).join('')||'<p class="muted">No overnight stay on the plan.</p>'}</section></section>`).join(''):empty('No itinerary days for this view','Your reservations and the full trip are still available.',optButton('See the whole trip','travel-whole','','primary'))}
 <details class="travel-reservations" ${planDisclosure('travel-reservations',false)}><summary>Reservations & tickets</summary>${reservations.filter(b=>relevant.has(b.id)).map(bookingCard).join('')||'<p>No reservations linked to this plan.</p>'}${others.length?`<details><summary>Other trip reservations (${others.length})</summary>${others.map(bookingCard).join('')}</details>`:''}</details>`;
}
let mapPinTarget=null;
let mapAllPlaces=false,mapCity='',mapHotel='',mapAway=false,mapFull=false,mapList=true;
function resetMapScope(){
 mapAllPlaces=false;mapCity=mapDay=mapHotel=mapFocusKey='';mapAway=false;mapPinTarget=null;
}
function mapModel(){
 const main=view==='map';
 return P.mapOverview(S,U,sid,{citiesOnly:main&&!mapAllPlaces,city:main?mapCity:'',day:main?mapDay:'',hotel:main?mapHotel:'',
  away:mapAway,backups:prefs().mapBackups||(!main&&mapFocusKey.startsWith('option:')),unscheduled:prefs().mapUnscheduled});
}
function visibleMapPoints(){return mapModel().visible;}
function mapSymbol(category){
 const paths={
  stay:'M2 5h2v9h16v-4a3 3 0 0 0-3-3h-6v6H2zm0 10h20v5h-2v-3H4v3H2z M10 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  sight:'M12 1 15.3 8 23 9 17.4 14.5 18.8 22 12 18.4 5.2 22 6.6 14.5 1 9 8.7 8z',
  travel:'M5 2h14q2 0 2 3v12h-2v4h-3v-3H8v3H5v-4H3V5q0-3 2-3 M6 5v6h12V5z M6 13v2h3v-2z M15 13v2h3v-2z',
  city:'M2 21V9h6V3h8v9h6v9z'
 };
 return `<span aria-hidden="true" class="geo-symbol geo-${category}"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" fill-rule="evenodd" d="${paths[category]}"/></svg></span>`;
}
function mapDistance(p,base){
 if(!base||!base.coordinates||p===base||p.category==='city'||p.miles==null)return '';
 return p.miles<.05?'&lt;0.1 mi':p.miles.toFixed(1)+' mi';
}
function mapRow(p,base){
 const distance=mapDistance(p,base);
 return `<div class="map-point-row" ${colorAttr(S.stops[p.stopId]?.location||p.name)}>
 <button type="button" class="map-point" data-action="map-select" data-key="${attr(p.key)}" data-map-key="${attr(p.key)}" data-map-select aria-pressed="${p.key===mapFocusKey}">
 ${mapSymbol(p.category)}<span><strong>${text(p.name)}</strong>
 <small>${p===base?'Distance reference · ':''}${p.alternative?'Alternative · ':''}${text(p.address||p.time||p.status||'')}${p.coordinates?'':' · Location not mapped'}</small></span>
 ${distance?`<b>${distance}</b>`:''}</button>
 ${optButton(p.coordinates?'Adjust map pin':'Add address or locate','map-address',`data-key="${attr(p.key)}"`,p.coordinates?'small quiet mapped-edit':'small quiet')}</div>`;
}
function mapPanelHTML(inline=false){
 const {visible,base,farCount,stopId,citiesOnly}=mapModel(),count=visible.filter(p=>p.coordinates).length;
 const groups=[['Distance reference',p=>p===base],['Attractions',p=>p.category==='sight'],['Stays',p=>p.category==='stay'&&p!==base],['Transport',p=>p.category==='travel'],['Destinations',p=>p.category==='city'],['Day trips · over 15 mi',p=>p.far]];
 const rows=groups.map(([label,test],index)=>{
  const subset=visible.filter(p=>test(p)&&(index===5||!p.far));
  return subset.length?`<h4>${label}</h4>${subset.map(p=>mapRow(p,base)).join('')}`:'';
 }).join('');
 return `<section class="connected-map ${inline?'inline-map':'address-map'} ${!inline&&!mapList?'no-list':''}" aria-label="Itinerary map">
 <div class="map-panel-heading"><h3>${text(S.stops[stopId]?.name||'Route map')}</h3><span>${count} of ${visible.length} ${citiesOnly?'cities':'places'} mapped</span>
 ${!inline?optButton(mapList?'Hide list':'Show list','map-list',`aria-expanded="${mapList}"`)+optButton(mapFull?'Exit full screen':'Full screen','map-full'):''}
 ${optButton('Close map','close-map','aria-label="Close itinerary map"','small quiet')}</div>
 <div id="journey-map" class="map-canvas" aria-label="Map of itinerary locations"></div>
 <div class="map-locations"><p class="map-selection" id="map-selection" role="status">${mapPinTarget?'Click the map to place the pin.':base?.coordinates?'Straight-line distances from the reference stay.':base?'Locate this stay to measure distances.':citiesOnly?'Choose a city to see stays and activities.':'Select a place to zoom in.'}</p>
 ${mapPinTarget?optButton('Cancel pin placement','cancel-map-pin'):''}
 <div class="map-points" aria-label="Locations">${rows||'<p>No locations in this view.</p>'}</div></div>
 <p id="map-tile-status" class="map-notice" role="status" hidden>Street tiles could not load. Your location list is still available. Open a place in OpenStreetMap to see street detail.</p>
 <div class="map-legend">${citiesOnly?'Select a city for details':mapSymbol('stay')+' Stay '+mapSymbol('sight')+' Attraction '+mapSymbol('travel')+' Transport'}
 ${base?.coordinates?'<span>Rings at ½ and 1 mile · straight-line distances</span>':stopId?'':'<span>Lines show stop order</span>'}
 ${farCount&&!mapAway?`<span>${farCount} distant locations hidden</span>`:''}</div></section>`;
}
function openMapAddress(key){
 const point=visibleMapPoints().find(p=>p.key===key),target=point?.kind==='stop'?S.stops[point.id]:U.ideas[point?.ideaId];if(!point||!target)return toast('Open the related idea to add a location.');
 const scope=point.kind==='stop'?'trip':'user',collection=point.kind==='stop'?'stops':'ideas';
 showEditor('Locate '+point.name,`<form id="map-address-form">${field('Place name or street address','location',target.location||'','text','required maxlength="200"')}<p class="muted">Save the address, then place its exact pin on the map. Search for the address in a map before pinning if needed.</p><button class="primary">Save address & place pin</button></form>`);
 editor.querySelector('form').onsubmit=e=>{e.preventDefault();const d=formValues(e.target),addr=d.location.trim();if(!addr)return;
  editEntity(collection,target.id,{location:addr,...(addr!==target.location?{lat:null,lng:null}:{})},scope,'Save map address');
  mapList=true;mapPinTarget={collection,id:target.id,scope,pointKey:key,address:addr};editor.close();render();
 };
}
function mapHTML(){
 const stops=C.stops(S,sid),{hotels,base,farCount,stopId,citiesOnly}=mapModel();
 const days=vals(S.days).filter(d=>alive(d)&&d.scenarioId===sid&&(!mapCity||d.stopId===mapCity)).sort((a,b)=>(dayDate(a)||'').localeCompare(dayDate(b)||''));
 return `<div class="map-workbench ${mapFull?'map-expanded':''}">
 <div class="map-controls">
 ${select('City','map-city',mapCity,[['','Whole itinerary'],...stops.map(s=>[s.id,s.name])])}
 ${select('Day','map-day',mapDay,[['','All days'],...days.map(d=>[d.id,(dayDate(d)?shortDate(dayDate(d)):'Day '+(Number(d.position)+1))+' · '+(S.stops[d.stopId]?.name||d.title)])])}
 ${hotels.length?select('Measure from','map-hotel',base?.key||'',[...(!base?[['','Choose a stay']]:[]),...hotels.map(p=>[p.key,p.name+(p.alternative?' · alternative':' · selected')+(!p.coordinates?' · unmapped':'')])]):''}
 ${farCount?`<label><input id="map-away" type="checkbox" ${mapAway?'checked':''}> Day trips (${farCount} over 15 mi)</label>`:''}
 ${citiesOnly?optButton('Show all places','map-all') :optButton('← All cities','map-overview')}
 ${!citiesOnly?`<label><input id="map-backups" type="checkbox" ${prefs().mapBackups?'checked':''}> Alternatives</label>`:''}
 ${!stopId&&!citiesOnly?`<label><input id="map-unscheduled" type="checkbox" ${prefs().mapUnscheduled?'checked':''}> Unscheduled ideas</label>`:''}
 </div>${mapPanelHTML()}</div>`;
}
function openCityMap(id){
 if(mapPinTarget)return;
 resetMapScope();mapCity=id;render();
}
function selectMapPoint(key,{pan=true,fromUser=false}={}){
 const points=visibleMapPoints(),point=points.find(point=>point.key===key);if(!point)return;
 if(fromUser&&view==='map'&&!mapCity&&point.kind==='stop'){openCityMap(point.id);return;}
 mapFocusKey=key;
 for(const node of app.querySelectorAll('[data-map-key]')){const active=node.dataset.mapKey===key;node.classList.toggle('map-selected',active);if(active&&node.closest('.workspace-body')){for(let parent=node.parentElement;parent&&parent!==app;parent=parent.parentElement){if(parent.matches('details[data-plan-disclosure]'))parent.open=true;}if(node.classList.contains('stop')){const disclosure=node.querySelector(':scope > details');if(disclosure)disclosure.open=true;}}if(node.hasAttribute('data-map-select'))node.setAttribute('aria-pressed',String(active));}
 for(const [id,marker] of mapMarkers)marker.getElement()?.classList.toggle('geo-current',id===key);
 const status=document.getElementById('map-selection');if(status)status.textContent=point.name+(point.coordinates?'':' · Add an address or locate it on the map.');
 const marker=mapMarkers.get(key);if(pan&&marker&&mapInstance){mapInstance.setView(marker.getLatLng(),Math.max(12,mapInstance.getZoom()),{animate:false});marker.openPopup();}
}
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&mapFull&&!document.querySelector('dialog[open]'))app.querySelector('[data-action="map-full"]')?.click();
});
function closeItineraryMap(){mapFull=false;mapPinTarget=null;planMapOpen=false;mapFocusKey='';mapOriginKey='';if(view==='map')view='plan';render();}
function focusOnMap(key){
 if(key.startsWith('option:')){const option=S.options[key.slice(7)],activity=option&&C.scheduledActivity(S,option);if(activity?.dayId)key='activity:'+activity.id;}
 if(view==='plan'&&planMapOpen&&mapOriginKey===key){closeItineraryMap();return;}
 mapOriginKey=key;mapFocusKey=key;if(view!=='map'){view='plan';planMapOpen=true;}render();
 requestAnimationFrame(()=>document.querySelector('.connected-map')?.scrollIntoView({block:'nearest',behavior:'instant'}));
}
async function drawMap(){
 const el=document.getElementById('journey-map');if(!el)return;const epoch=++mapDrawEpoch;
 try{
  if(!window.L){if(!leafletReady)leafletReady=Promise.all([loadCSS('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'),loadScript('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js')]).catch(error=>{leafletReady=null;throw error;});await leafletReady;}
  if(!el.isConnected||epoch!==mapDrawEpoch)return;
  const L=window.L,{visible:points,base}=mapModel(),coords=[];mapInstance=L.map(el,{zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false}).setView([54,-4],5);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,referrerPolicy:'origin',attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).on('tileerror',()=>{const status=document.getElementById('map-tile-status');if(el.isConnected&&status)status.hidden=false;}).addTo(mapInstance);
  if(mapPinTarget){
   mapInstance.getContainer().classList.add('pin-placement');
   mapInstance.once('click',ev=>{const target=mapPinTarget;if(!target)return;mapPinTarget=null;editEntity(target.collection,target.id,{lat:ev.latlng.lat,lng:ev.latlng.lng},target.scope,'Place map pin');mapFocusKey=target.pointKey;render();toast('Map pin saved.');});
  }
  if(base?.coordinates){
   for(const miles of [1,.5]){
    const circle=L.circle(base.coordinates,{radius:1609.344*miles,color:'#174574',weight:1.6,dashArray:miles===1?'6 5':null,fillOpacity:.075,interactive:false}).addTo(mapInstance);
    const bounds=circle.getBounds();coords.push(bounds.getNorthEast(),bounds.getSouthWest());
   }
  }
  for(const point of points){if(!point.coordinates)continue;coords.push(point.coordinates);
   const popup=document.createElement('div');const heading=document.createElement('strong');heading.textContent=point.name;popup.append(heading);
   const open=document.createElement('button');open.type='button';open.textContent=point.kind==='stop'?'Open itinerary stop':'Open details';open.onclick=()=>{if(point.kind==='stop')jump(point.id);else if(point.kind==='activity')openActivity(point.id);else if(point.kind==='option')openOption(point.id);else openIdea(point.id);};popup.append(open);
   const drillDown=view==='map'&&point.kind==='stop'&&!mapCity&&!mapPinTarget;
   const distance=mapDistance(point,base);
   const address=document.createElement('p');address.textContent=point.address;popup.insertBefore(address,open);
   if(distance){const detail=document.createElement('small');detail.innerHTML=distance+' straight line from '+text(base.name);popup.insertBefore(detail,open);}
   const icon=L.divIcon({className:'geo-pin',iconSize:[28,28],popupAnchor:[0,-13],html:mapSymbol(point.category)});
   const marker=L.marker(point.coordinates,{icon,title:point.name,zIndexOffset:point===base?900:point.kind==='stop'?-500:0}).addTo(mapInstance);
   if(!drillDown)marker.bindPopup(popup);
   marker.on('click',()=>selectMapPoint(point.key,{pan:false,fromUser:true}));mapMarkers.set(point.key,marker);
   marker.bindTooltip(text(point.name),{interactive:drillDown,permanent:true,direction:'right',offset:[12,0],className:'geo-label'});
   marker.getElement().setAttribute('aria-label',drillDown?'View '+point.name+' details':'Locate '+point.name+' on map');
   if(drillDown){
    marker.getElement().addEventListener('keydown',e=>{
     if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();openCityMap(point.id);}
    });
    const label=marker.getTooltip().getElement();
    label.style.cursor='pointer';
    L.DomEvent.on(label,'click',e=>{L.DomEvent.stop(e);openCityMap(point.id);});
   }
  }
  function layoutLabels(){
   if(!el.isConnected)return;
   const layers=points.filter(p=>p.coordinates&&mapInstance.hasLayer(mapMarkers.get(p.key)));
   const rank=p=>p.key===mapFocusKey?0:p===base?1:p.kind==='stop'?(mapInstance.getZoom()<10?2:5):p.category==='stay'?3:4;
   layers.sort((a,b)=>rank(a)-rank(b));
   const occupied=layers.map(p=>{const {x,y}=mapInstance.latLngToContainerPoint(p.coordinates);return [x-13,y-13,x+13,y+13];});
   for(const p of layers){
    const label=mapMarkers.get(p.key).getTooltip()?.getElement();if(!label)continue;
    const {x,y}=mapInstance.latLngToContainerPoint(p.coordinates),w=label.offsetWidth,h=label.offsetHeight;
    label.style.visibility='hidden';
    for(const [dx,dy] of [[18,-h/2],[-18-w,-h/2],[-w/2,-18-h],[-w/2,18],[18,-h-8],[-18-w,-h-8],[18,8],[-18-w,8]]){
     const a=x+dx,b=y+dy,c=a+w,d=b+h;
     if(a<1||b<1||c>el.clientWidth||d>el.clientHeight||occupied.some(([l,t,r,f])=>a<r+2&&c>l-2&&b<f+2&&d>t-2))continue;
     label.style.translate=(dx-18)+'px '+(dy+h/2)+'px';
     label.style.visibility='visible';occupied.push([a,b,c,d]);break;
    }
   }
  }
  const groupedLayers=[];
  function refreshClusters(){
   groupedLayers.splice(0).forEach(layer=>layer.remove());
   const candidates=points.filter(p=>p.kind!=='stop'&&p.coordinates&&mapMarkers.has(p.key));
   if(mapInstance.getZoom()>8||mapPinTarget){for(const p of candidates){const m=mapMarkers.get(p.key);if(!mapInstance.hasLayer(m))m.addTo(mapInstance);}return;}
   const buckets=new Map();
   for(const p of candidates){const xy=mapInstance.latLngToLayerPoint(p.coordinates),k=Math.floor(xy.x/38)+':'+Math.floor(xy.y/38);if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(p);}
   for(const group of buckets.values()){
    if(group.length<2||group.some(p=>p.key===mapFocusKey)){for(const p of group){const m=mapMarkers.get(p.key);if(!mapInstance.hasLayer(m))m.addTo(mapInstance);}continue;}
    for(const p of group){const m=mapMarkers.get(p.key);if(mapInstance.hasLayer(m))m.remove();}
    const center=group.reduce((a,p)=>[a[0]+p.coordinates[0]/group.length,a[1]+p.coordinates[1]/group.length],[0,0]);
    const xy=mapInstance.latLngToLayerPoint(center);
    if(points.some(p=>p.kind==='stop'&&p.coordinates&&mapInstance.latLngToLayerPoint(p.coordinates).distanceTo(xy)<28))xy.y-=30;
    const marker=L.circleMarker(mapInstance.layerPointToLatLng(xy),{radius:11,color:'#aac0dc',fillColor:'#315177',fillOpacity:1}).addTo(mapInstance);
    marker.bindTooltip(String(group.length),{permanent:true,direction:'center',className:'map-stop-number'});marker.on('click',()=>mapInstance.setView(center,Math.max(10,mapInstance.getZoom()+2),{animate:false}));groupedLayers.push(marker);
   }
  }
  const route=points.filter(p=>p.kind==='stop'&&p.coordinates).map(p=>p.coordinates);
  if(route.length>1)L.polyline(route,{color:'#bccbdf',weight:2,dashArray:'6 6'}).addTo(mapInstance);
  if(coords.length>1)mapInstance.fitBounds(coords,{padding:[28,28],maxZoom:13});else if(coords.length)mapInstance.setView(coords[0],12);
  mapInstance.on('zoomend',refreshClusters);refreshClusters();
  mapInstance.on('moveend resize',layoutLabels);layoutLabels();
  if(mapFocusKey&&!mapPinTarget)selectMapPoint(mapFocusKey);
  if(document.fonts)document.fonts.ready.then(layoutLabels);
 }catch(_){if(el.isConnected){el.innerHTML='<div class="map-unavailable"><h4>Map unavailable</h4><p>Connect to load the map. Your itinerary and location list remain available.</p></div>';if(mapFocusKey)selectMapPoint(mapFocusKey,{pan:false});}}
}
function loadScript(src){return new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=reject;document.head.append(s);});}
function loadCSS(href){return new Promise((resolve,reject)=>{if(document.querySelector(`link[href="${href}"]`))return resolve();const l=document.createElement('link');l.rel='stylesheet';l.href=href;l.onload=resolve;l.onerror=reject;document.head.append(l);});}
function settingsHTML(){const tabs=[['This trip',[['trip','Trip & alternatives'],['travelers','Travelers & households'],['currency','Currencies']]],['Your defaults',[['display','Display'],['templates','Types & fields'],['time','Time blocks'],['tasks','Planning tasks']]],['This device',[['offline','Offline & backups']]]];let html='';const p=prefs();
if(settingsTab==='display')html=`<h3>Make the workspace yours</h3><p>Useful defaults stay here. Everyday editing stays with your plan.</p><form id="display-settings" class="field-list">${select('Default detail','density',p.density||'compact',[['compact','Compact'],['detailed','Detailed']])}<label class="check"><input name="showNotes" type="checkbox" ${p.showNotes!==false?'checked':''}> Show notes in Detailed view</label><label class="check"><input name="mapBackups" type="checkbox" ${p.mapBackups?'checked':''}> Show backup options on the map by default</label><label class="check"><input name="mapUnscheduled" type="checkbox" ${p.mapUnscheduled?'checked':''}> Show unscheduled ideas on the map by default</label><button class="primary">Save display defaults</button></form>`;
if(settingsTab==='trip')html=`<h3>Your trip</h3><form id="trip-name-form">${field('Trip name','name',S.meta.name,'text','required maxlength="120"')}<div class="add-row"><button class="primary">Save name</button></div></form><h3>Itinerary alternatives</h3><p>Each alternative has its own stops, dates, selections and budget. Actual bookings remain shared records.</p>${scenarios().map(s=>`<article class="booking-card"><div class="row"><h4>${text(s.name)}</h4>${s.id===S.meta.activeScenario?'<span class="badge booked">Active travel plan</span>':''}</div><p class="muted">${text(s.startDate||'Dates open')} · ${money(s.budget)} budget</p><div class="add-row">${optButton('Edit dates & details','scenario-settings',`data-id="${s.id}"`)}${s.id===S.meta.activeScenario?'':optButton('Archive','archive-scenario',`data-id="${s.id}"`,'danger')}${optButton('Duplicate','duplicate-scenario',`data-id="${s.id}"`)}${optButton('Make active','activate-scenario',`data-id="${s.id}"`)}</div></article>`).join('')}<div class="add-row">${optButton('+ New alternative','new-scenario','','primary')}</div>`;
if(settingsTab==='templates')html=`<h3>Predictable fields, freely customizable</h3><p>These templates apply to new items. Removing a field from a template never erases existing item values.</p>${vals(U.templates).filter(alive).map(t=>`<article class="booking-card"><div class="row"><h4>${text(t.name)}</h4>${optButton('Edit template','template',`data-id="${t.id}"`)}</div><p class="muted">${(t.fields||[]).map(f=>text(f.label)).join(' · ')||'Name and common details only'}</p><p class="muted">Summary: ${(t.summaryFields||[]).map(text).join(' · ')||'No additional fields'}</p></article>`).join('')}<div class="add-row">${optButton('+ Custom type','new-template','','primary')}</div>`;
if(settingsTab==='time')html=`<h3>Flexible time blocks</h3><p>One block per line: name | approximate start time. Leave the time blank for Anytime. Exact reservations retain their own local times and time zones.</p><form id="time-blocks-form">${field('Blocks','blocks',(p.timeBlocks||[]).map(b=>b.name+' | '+b.start).join('\n'),'textarea')}<div class="add-row"><button class="primary">Save time blocks</button></div></form>`;
if(settingsTab==='tasks')html=`<h3>Optional planning tasks</h3><form id="task-settings" class="field-list"><label class="check"><input name="tasksEnabled" type="checkbox" ${p.tasksEnabled!==false?'checked':''}> Show Planning Tasks and its attention-panel section</label>${field('Statuses, one per line','statuses',(p.taskStatuses||['To do','In progress','Done']).join('\n'),'textarea')}${field('Custom task fields, one label per line','taskFields',(p.taskFields||[]).map(f=>f.label).join('\n'),'textarea')}<button class="primary">Save task settings</button></form><p style="margin-top:16px">Existing tasks keep their values when you change these defaults.</p>`;
if(settingsTab==='travelers')html=`<h3>People on the trip</h3><p>These are travelers and cost-allocation groups. Existing account access rules are unchanged.</p>${vals(S.travelers).filter(alive).map(t=>`<article class="booking-card"><div class="row"><strong>${text(t.name)}</strong>${optButton('Edit','traveler',`data-id="${t.id}"`)}</div><p class="muted">${text(S.households[t.householdId]?.name||'No household assigned')}</p></article>`).join('')}<div class="add-row">${optButton('+ Traveler','add-traveler','','primary')}</div><h3>Households</h3>${vals(S.households).filter(alive).map(h=>`<article class="booking-card"><div class="row"><strong>${text(h.name)}</strong>${optButton('Edit','household',`data-id="${h.id}"`)}</div></article>`).join('')}<div class="add-row">${optButton('+ Household','add-household')}</div><hr><label class="check"><input id="reimbursement-enabled" type="checkbox" ${p.trackReimbursements?'checked':''}> Track reimbursements separately from cost shares</label>`;
if(settingsTab==='currency'){const lock=S.meta.rateLock;html=`<h3>Original prices, one working currency</h3><p>Original quotes stay in their quoted currency. Estimates refresh automatically with daily reference rates. Actual payment charges stay fixed.</p><form id="currency-form" class="field-list">${select('Trip budget currency','currency',S.meta.currency,['USD','GBP','EUR','CAD','AUD','NZD','JPY','CHF','SEK','NOK','DKK'].map(c=>[c,c]))}<button class="primary">Use this currency</button></form><h3>${lock?'Planning rate locked':'Automatic rate updates'}</h3><p>${text(lock?.asOf||rates.asOf||'No rate date available')}${rates.notice?' · '+text(rates.notice):''}</p><div class="add-row">${optButton(lock?'Unlock rates':'Lock current rates','rate-lock','','primary')}${optButton('Refresh rates','refresh-rates')}</div><div class="table-wrap"><table><thead><tr><th>Original currency</th><th>1 unit in ${text(S.meta.currency)}</th></tr></thead><tbody>${Object.entries(fx()).map(([c,n])=>`<tr><td>${text(c)}</td><td>${Number(n).toFixed(5)}</td></tr>`).join('')}</tbody></table></div><h3>Set a manual planning rate</h3><form id="manual-rate" class="form-grid">${field('Original currency','currency','GBP','text','required minlength="3" maxlength="3"')}${field('1 unit equals this many '+S.meta.currency,'rate','','number','required min="0.000001"')}<button class="primary full">Save & lock planning rate</button></form><p style="margin-top:15px">Reference data: <a href="https://frankfurter.dev/" target="_blank" rel="noopener noreferrer">Frankfurter</a>. Card fees and actual bank rates can differ.</p>`;}
if(settingsTab==='offline')html=`<h3>${offlineReady?"Ready offline":"Not downloaded on this device"}</h3><p>Download the workspace, plans, ideas and attached reservation files for this browser. Offline edits and expenses queue locally and sync when connected. Map tiles stay online.</p><div class="add-row">${optButton(offlineReady?'Update offline copy':'Download for offline use','download-offline','','primary')}${optButton('Private backup (JSON)','export-backup')}${optButton('Preview trip summary','trip-summary')}</div><p style="margin-top:13px">${offlineReady?'Last offline download: '+text(offlineReady):'No complete offline download recorded in this browser.'}</p><p>Your changes are also saved locally as you work. A backup export includes this trip and your idea collection; keep it private.</p><h3>Pending changes</h3><p>${queue.length} queued operations. ${text(syncError||'Updates save automatically.')}</p>${optButton('Retry synchronization','sync-now')}`;
return `<div class="section-title"><div><h2>Settings</h2><p>Customize the tools without crowding the trip.</p></div></div><div class="settings-layout"><nav class="settings-nav" aria-label="Settings sections">${tabs.map(([label,links])=>`<div class="settings-scope"><strong>${text(label)}</strong>${links.map(([id,name])=>optButton(text(name),'settings-section',`data-section="${id}" aria-pressed="${id===settingsTab}"`,id===settingsTab?'active':'')).join('')}</div>`).join('')}</nav><section class="settings-panel">${html}</section></div>`;}
function routeStripHTML(){
 const stops=P.routeStops(S,sid);if(!stops.length)return '';
 if(!stops.some(st=>st.id===routeStopId))routeStopId=stops[0].id;
 return `<nav class="route-strip" aria-label="Trip route"><ol class="route-stops">${stops.map(st=>`<li ${colorAttr(st.location||st.name)}><button type="button" data-action="route-stop" data-id="${attr(st.id)}" ${st.id===routeStopId?'aria-current="location"':''} aria-label="Jump to ${attr(st.name)}, ${attr(st.start?dateSpan(st.start,st.end):'dates not set')}"><span class="route-marker" aria-hidden="true"><span class="route-dot"></span><svg class="route-pin" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7Zm0 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z"/></svg></span><span class="route-name">${text(st.name)}</span><span class="route-dates">${text(st.start?dateSpan(st.start,st.end):'Dates not set')}</span></button></li>`).join('')}</ol></nav>`;
}
function selectRouteStop(id,{reveal=false}={}){
 if(!C.stops(S,sid).some(st=>st.id===id))return;
 routeStopId=id;syncStopShortcuts(id);const strip=app.querySelector('.route-strip');if(!strip)return;
 for(const button of strip.querySelectorAll('[data-action="route-stop"]')){if(button.dataset.id===id)button.setAttribute('aria-current','location');else button.removeAttribute('aria-current');}
 if(reveal){const button=Array.from(strip.querySelectorAll('button')).find(button=>button.dataset.id===id);if(!button)return;const area=strip.getBoundingClientRect(),rect=button.getBoundingClientRect();let delta=0;if(rect.left<area.left+8)delta=rect.left-area.left-8;else if(rect.right>area.right-8)delta=rect.right-area.right+8;if(delta)strip.scrollBy({left:delta,behavior:'instant'});}
}
function syncRouteFromScroll(){
 if(view!=='plan'||!S)return;const strip=app.querySelector('.route-strip');if(!strip)return;
 const nodes=Array.from(app.querySelectorAll('.plan-timeline > .stop'));if(!nodes.length)return;
 if(routeJumpId&&nodes.some(node=>node.dataset.stopId===routeJumpId)){selectRouteStop(routeJumpId,{reveal:true});return;}
 if(window.scrollY>0&&window.scrollY+innerHeight>=document.documentElement.scrollHeight-4&&nodes.at(-1).getBoundingClientRect().bottom>0){selectRouteStop(nodes[nodes.length-1].dataset.stopId,{reveal:true});return;}
 if(nodes.at(-1).getBoundingClientRect().bottom<=0)return;
 const line=Math.max(120,Math.min(innerHeight*.4,strip.getBoundingClientRect().bottom+40));
 let current=nodes[0];for(const node of nodes){if(node.getBoundingClientRect().top<=line)current=node;else break;}
 selectRouteStop(current.dataset.stopId,{reveal:true});
}
function goToRouteStop(id){
 const st=C.stops(S,sid).find(st=>st.id===id);if(!st)return;
 const node=document.getElementById('stop-'+id);if(!node)return;
 node.querySelector(':scope > details').open=true;
 if(!node.querySelector('.itinerary-day[open]')){
  const entries=P.stopItinerary(S,sid,id).days;const day=entries.find(entry=>dayDate(entry.day)>=today())?.day||entries[0]?.day;
  if(day){const disclosure=document.getElementById('day-'+day.id);if(disclosure)disclosure.open=true;}
 }
 if(planMapOpen){mapFocusKey='stop:'+id;if(matchMedia('(max-width:1099px)').matches){planMapOpen=false;mapOriginKey='';}}
 routeStopId=id;routeJumpId=id;jump(id);
}
function render(){if(!S||!U)return;
 if(view!=='map')mapFull=false;
 if(mapCity&&!C.stops(S,sid).some(st=>st.id===mapCity))resetMapScope();
 if(budgetTrial&&budgetTrial.sid!==sid)budgetTrial=null;const scroll=window.scrollY,routeLeft=app.querySelector('.route-strip')?.scrollLeft||0;
 for(const disclosure of app.querySelectorAll('[data-plan-disclosure]'))planDisclosures.set(disclosure.dataset.planDisclosure,disclosure.open);
 mapDrawEpoch++;if(mapInstance){mapInstance.stop();mapInstance.remove();mapInstance=null;}mapMarkers=new Map();const ss=C.stops(S,sid);if(!ss.some(st=>st.id===routeStopId))routeStopId=ss[0]?.id||'';document.title=S.meta.name+' · Furlong';const nav=[['overview','','Overview'],['plan','','Itinerary'],['ideas','','Saved Ideas'],['stays','','Stays'],['transport','','Transport'],['budget','','Budget'],['reservations','','Reservations'],['compare','','Compare'],['map','','Map'],['travel','','Travel'],...(prefs().tasksEnabled!==false?[['tasks','','Tasks']]:[]),['settings','','Settings']];const body=view==='overview'?editorialOverview():view==='stays'||view==='transport'?editorialOptions(view):view==='reservations'?reservationHTML():view==='plan'?planHTML():view==='ideas'?ideasHTML():view==='tasks'?tasksHTML():view==='compare'?compareHTML():view==='budget'?budgetHTML():view==='travel'?travelHTML():view==='map'?mapHTML():settingsHTML();app.innerHTML=`<div class="shell ${view==='plan'?'plan-view':''} density-${prefs().density||'compact'} ${prefs().showNotes===false?'hide-notes':''}"><aside class="sidebar"><a class="brand" href="/"><picture class="brand-mark"><source media="(max-width: 700px)" srcset="/static/brand/bear-head.svg?v=5" type="image/svg+xml"><source media="(max-width: 700px)" srcset="/static/brand/bear-head.png?v=1" type="image/png"><source srcset="/static/brand/bear-walking.svg?v=5" type="image/svg+xml"><img class="furlong-bear-mark" src="/static/brand/bear-walking.png?v=1" alt="" width="64" height="32" decoding="async"></picture><span class="wordmark">furlong<span>.</span></span></a><nav class="nav-stack" aria-label="Trip navigation">${nav.map(([id,icon,name])=>`<button data-action="view" data-view="${id}" class="${view===id?'active':''}" ${view===id?'aria-current="page"':''}>${navSymbol(id)}${name}</button>`).join('')}</nav><div class="mobile-account"><a class="button small" href="/">My Trips</a>${optButton('Sign out','logout','','small quiet')}</div><div class="sidebar-footer"><a href="/">← My Trips</a>${optButton('Sign out','logout','','small quiet')}</div></aside><main class="main" id="workspace" tabindex="-1"><header class="topbar"><div class="title-group"><div><h1>${text(S.meta.name)}</h1>${tripHeaderHTML()}${view==='plan'?routeHeader(ss):''}</div></div><div class="header-actions"><span class="sync" data-sync role="status">Saved</span>${optButton('Undo','undo','','small quiet')}${view==='ideas'||(view==='plan'&&!ss.length)?'':optButton('+ Save an idea','add-idea','','primary small')}${view==='plan'?optButton('Preview trip summary','trip-summary','','small'):optButton('Settings','view','data-view="settings"','small')}</div></header>${!navigator.onLine?'<p class="offline-banner">Offline. Your downloaded plans remain available; edits and expenses will sync when you reconnect.</p>':''}<div class="modebar" ${view==='compare'?'style="display:none"':''}><div class="tabs" aria-label="Itinerary alternatives">${scenarios().map((s,i)=>`<button style="--city:${colors[i%colors.length][0]}" class="${s.id===sid?'active':''}" aria-pressed="${s.id===sid}" data-action="scenario" data-id="${s.id}">${text(s.name)}${s.id===S.meta.activeScenario?'<span class="active-plan-label">Active</span>':''}</button>`).join('')}</div>${view==='plan'?`<details class="view-options"><summary>View options</summary><div class="segmented" role="group" aria-label="Workspace detail">${optButton('Compact','density','data-value="compact"',prefs().density!=='detailed'?'active':'')}${optButton('Detailed','density','data-value="detailed"',prefs().density==='detailed'?'active':'')}</div></details>`:''}</div>${view==='plan'?routeStripHTML():''}${body}</main></div>`;updateSync();wireView();if(view==='budget')wireBudget();window.scrollTo({top:scroll,behavior:'instant'});const route=app.querySelector('.route-strip');if(route){route.scrollLeft=routeLeft;requestAnimationFrame(syncRouteFromScroll);}if(view==='map'||(view==='plan'&&planMapOpen))drawMap();}
function jump(id,instant=false){view='plan';render();requestAnimationFrame(()=>{const target=document.getElementById('stop-'+id)||document.getElementById('group-'+id)||app.querySelector('[data-group-id="'+CSS.escape(id)+'"]')||document.getElementById('day-'+id)||document.getElementById('item-'+id);if(!target){if(id==='bookings'){view='reservations';render();}return;}
 const city=target.matches('.stop')?target:target.closest('.stop');if(city){routeJumpId=city.dataset.stopId;rememberPlace(routeJumpId,target.matches('.itinerary-day')?id:null);selectRouteStop(routeJumpId,{reveal:true});}
 const direct=target.querySelector(':scope > details[data-plan-disclosure]');
 if(direct)direct.open=true;
 for(let node=target;node&&node!==app;node=node.parentElement){
  if(node.matches('details[data-plan-disclosure]'))node.open=true;
 }
 target.classList.add('flash-target');target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:instant||matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});setTimeout(()=>target.classList.remove('flash-target'),3000);});}
function setView(next){const previous=view;if(next==='budget')planPreference('budgetSeen',true);routeJumpId='';mapPinTarget=null;view=next;if(view==='travel'){sid=S.meta.activeScenario||sid;travelWhole=null;}render();window.scrollTo({top:0,behavior:'instant'});if(previous!=='plan')restorePlace();}
function contextGroup(gid,g=S.groups[gid]){const st=S.stops[g?.stopId];return {g,st,fields:{startDate:g?.startDate||st?.startDate||'',endDate:g?.endDate||(st?.startDate?C.datePlus(st.startDate,Number(st.nights||0)):''),guests:vals(S.travelers).filter(alive).length||null}};}
function newIdeaOption(idea,g,fields={}){return {id:uid(),scenarioId:g.scenarioId,groupId:g.id,ideaId:idea.id,type:idea.type,label:'',fields:{...fields},quote:{amount:null,currency:S.meta.currency,basis:'total',quantity:1,units:1,startDate:fields.startDate||'',endDate:fields.endDate||'',conditions:C.conditions(fields),checkedAt:null},quoteHistory:[],stage:'idea',parts:[],bookingId:null,confirmed:false,position:C.options(S,g.id).length,archived:false};}
function openAddIdea(groupId=null,existingIdeaId=null,newGroup=null){
 const group=newGroup||(groupId&&S.groups[groupId]),existing=existingIdeaId&&U.ideas[existingIdeaId];
 const ctx=group?contextGroup(group.id,group):null;
 const html=`<form id="new-idea">
 <p class="muted">${group?'Adding to '+text(group.name)+' · '+text(S.scenarios[group.scenarioId]?.name):'Save to this trip and your collection. A name is enough.'}</p>
 ${field(existing?'Name for this plan':'Name','name',existing?.name||'','text','required maxlength="160"')}
 ${group?'':'<details class="idea-more"><summary>Type, link, location and notes</summary>'}
 ${select('Type','type',existing?.type||group?.type||'idea',templates())}
 <div data-new-option-details></div>
 ${linkField(existing?.website)}
 <div class="add-row">${optButton('Try filling details from link','fill-link')}</div>
 <p data-link-preview-note class="muted"></p>
 ${!existing?field('Location','location',ctx?.st?.location||''):''}
 ${field('Notes','notes',existing?.notes||'','textarea')}
 ${group?'':'</details>'}
 <button class="primary">${group?'Save option':'Save idea'}</button></form>`;
 showEditor(existing?'Use '+existing.name:newGroup?'Add accommodation':group?'Add an option':'Save an idea',html,'ROOM FOR POSSIBILITIES');
 const form=editor.querySelector('form');
 const drafts={};
 let renderedType=null;
 const showOptionFields=()=>{
  const container=form.querySelector('[data-new-option-details]');
  if(renderedType)drafts[renderedType]=formValues(container);
  if(!group)return;
  const type=form.elements.type.value,draft=drafts[type]||{};
  renderedType=type;
  const common={...ctx.fields,travelers:ctx.fields.guests};
  const from=S.stops[group.fromStopId],to=S.stops[group.toStopId];
  if(from||to){common.origin=from?.location||from?.name||'';common.destination=to?.location||to?.name||'';}
  const fields={...common,...Object.fromEntries(
   Object.entries(draft).filter(([key])=>key.startsWith('field_')).map(([key,value])=>[key.slice(6),value]))};
  const descriptors=(U.templates[type]||U.templates.idea)?.fields||[];
  const days=['activity','restaurant'].includes(type)?dayChoices(group.scenarioId):[];
  const quote={amount:draft.quote_amount,currency:draft.quote_currency,basis:draft.quote_basis,quantity:draft.quote_quantity??1,units:draft.quote_units};
  container.innerHTML=`<div class="quick-price"><div class="form-grid">${quoteAmountFields(quote,'quote_','Estimated price (optional)')}</div>${quoteFields(quote,'quote_',false)}<p class="quote-preview" data-quote-total aria-live="polite"></p></div>${descriptors.length?`<h3>${text(U.templates[type]?.name||'Option')} details</h3>
   <div class="form-grid">${descriptors.map(f=>field(f.label,'field_'+f.key,fields[f.key]??'',f.kind)).join('')}</div>`:''}
   ${days.length?select('Add to itinerary day (optional)','dayId',draft.dayId||'',[['','Leave unscheduled'],...days]):''}
   ${['flight','transport'].includes(type)?'<section class="inline-legs"><h4>Travel legs (optional)</h4><div data-draft-legs></div><button type="button" data-add-draft-leg>+ Add a leg</button></section>':''}`;
  const legList=container.querySelector('[data-draft-legs]');
  if(legList){
   const addLeg=(values={})=>{const row=document.createElement('fieldset');row.className='inline-leg';row.innerHTML=`<legend>Travel leg</legend><div class="form-grid">${field('From','origin',values.origin||'')}${field('To','destination',values.destination||'')}${field('Departure date','startDate',values.startDate||fields.startDate||'','date')}${field('Arrival date','endDate',values.endDate||'','date')}${field('Departure local time','departureTime',values.departureTime||'','time')}${field('Arrival local time','arrivalTime',values.arrivalTime||'','time')}${field('Mode','mode',values.mode||(type==='flight'?'Flight':''))}${field('Duration (hours, optional)','duration',values.duration??'','number')}</div><button type="button" class="danger" data-remove-draft-leg>Remove leg</button>`;row.querySelector('[data-remove-draft-leg]').onclick=()=>row.remove();legList.append(row);};
   container.querySelector('[data-add-draft-leg]').onclick=()=>{addLeg();legList.lastElementChild.querySelector('input').focus();};
  }
  wireQuickPrice(form,'quote_');
 };
 form.elements.type.onchange=showOptionFields;
 showOptionFields();
 form.onsubmit=e=>{
  e.preventDefault();
  if(!form.reportValidity())return;
  const data=formValues(form);
  const idea=existing||{id:uid(),name:data.name,type:data.type,website:data.website,
   location:data.location,notes:data.notes,originTripId:tid,createdAt:new Date().toISOString(),favorite:false,archived:false};
  const changes=[];
  if(newGroup)changes.push(['groups',newGroup.id,newGroup]);
  if(!existing)changes.push(['ideas',idea.id,idea,'user']);
  if(group){
   const fields={...ctx.fields};
   for(const [key,value] of Object.entries(data))if(key.startsWith('field_'))fields[key.slice(6)]=value;
   const day=S.days[data.dayId];
   if(day)fields.startDate=dayDate(day)||'';
   if(existing&&data.notes!==existing.notes)fields.notes=data.notes;
   const option=newIdeaOption(idea,group,fields);
   option.type=data.type;
   if(existing&&data.name!==idea.name)option.label=data.name;
   if(existing&&data.website!==(idea.website||''))option.website=data.website;
   const savedLegs=[...form.querySelectorAll('.inline-leg')].map(row=>formValues(row)).filter(f=>f.origin||f.destination);
   if(savedLegs.length){
    option.fields.priceCoversLegs=true;
    option.parts=savedLegs.map(f=>({id:uid(),name:[f.origin,f.destination].filter(Boolean).join(' → '),type:f.mode&&f.mode.toLowerCase()!=='flight'?'transport':data.type,fields:f,quote:{amount:null,currency:S.meta.currency,basis:'total',quantity:1,units:1,startDate:f.startDate||'',endDate:f.endDate||'',conditions:C.conditions(f),checkedAt:null},quoteHistory:[],bookingId:null,confirmed:false}));
   }
   if(data.quote_amount!==null){
    option.quote={...option.quote,amount:data.quote_amount,currency:data.quote_currency.toUpperCase(),
     basis:data.quote_basis,quantity:data.quote_quantity,units:data.quote_units,checkedAt:new Date().toISOString()};
   }
   changes.push(['options',option.id,option]);
   if(day)changes.push(C.scheduleActivityChange(S,option,day,option.label||idea.name,fields));
  }
  addChanges(changes,group?'Save option':'Save idea');
  editor.pendingSave=null;editor.close();render();
  toast(group?'Option saved.':'Idea saved to your collection.');
 };
 form.querySelector('[data-action="fill-link"]').onclick=async()=>{const url=form.elements.website.value,note=form.querySelector('[data-link-preview-note]');if(!url){note.textContent='Paste a link first, or keep entering details manually.';return;}note.textContent='Reading available page details…';try{const response=await requestAPI(`/api/planner/${tid}/link-preview`,{method:'POST',body:JSON.stringify({url})});const data=await response.json();for(const [k,v] of Object.entries(data.suggestions||{}))if(form.elements[k]&&!form.elements[k].value)form.elements[k].value=v;note.textContent=data.notice;}catch(_){note.textContent='Details could not be read. Manual entry is available.';}};}
function openIdea(id){const idea=U.ideas[id];showEditor(idea.name,`<form id="idea-details"><p class="muted">Core details are shared wherever this idea is used. Dates, quotes and choices stay independent in each plan.</p>${field('Name','name',idea.name,'text','required maxlength="160"')}${select('Type','type',idea.type,templates())}${field('Location / address','location',idea.location||'')}${field('Website','website',idea.website||'','url')}${field('Notes','notes',idea.notes||'','textarea')}<p class="muted">Use a place name or street address. Place the exact pin from the Map screen.</p><span class="save-status" data-editor-saved>Edits save automatically.</span></form><h3 style="margin:20px 0 10px">Image</h3>${idea.image?`<img src="${attr(idea.image.url)}" alt="${attr(idea.name)}" style="width:100%;max-height:180px;object-fit:cover;border-radius:8px">`:''}<label>Upload image<input id="idea-image" type="file" accept="image/png,image/jpeg,image/webp"></label><div class="editor-actions">${optButton('Use in a plan','use-idea',`data-id="${id}"`,'primary')}${optButton('Archive idea','archive-idea',`data-id="${id}"`,'danger')}</div>`,'SHARED IDEA');autosave(editor.querySelector('form'),data=>{editEntity('ideas',id,data,'user','Edit shared idea');render();});editor.querySelector('#idea-image').onchange=async e=>{const f=e.target.files[0];if(!f)return;const uploaded=await upload(f);if(uploaded){editEntity('ideas',id,{image:uploaded},'user','Add idea image');render();openIdea(id);}};wireEditorActions();}
function openOption(id,partId=null){const option=S.options[id];if(!option)return;const item=partId?option.parts.find(p=>p.id===partId):option;if(!item)return;const group=S.groups[option.groupId],template=U.templates[item.type]||U.templates.idea,fields=item.fields||{};
const descriptors=[...(template.fields||[])];for(const key of Object.keys(fields))if(!descriptors.some(f=>f.key===key)&&!['notes'].includes(key))descriptors.push({key,label:item.customLabels?.[key]||key,kind:'text'});
const bundleQuote=Boolean(option.fields?.priceCoversLegs),separatePricing=(option.parts||[]).some(p=>C.booking(S,p)||p.quote?.amount!=null);
const allowQuote=partId?!(bundleQuote&&option.quote?.amount!=null&&!separatePricing):!item.parts?.length||(bundleQuote&&!separatePricing);
const q=item.quote||{amount:null,currency:S.meta.currency,basis:'total',quantity:1,units:1},quoteHTML=`<form id="quote-form"><h3>Quote</h3><p class="muted">The previous quote remains a provisional reference if dates or conditions change.</p><div class="form-grid">${field('Quoted unit price or total','amount',q.amount??'','number')}${field('Currency','currency',q.currency||S.meta.currency,'text','required minlength="3" maxlength="3"')}${select('Pricing basis','basis',q.basis||'total',[['total','Total for this option'],['person','Per person'],['room-night','Per room, per night'],['vehicle-day','Per vehicle, per day'],['unit','Custom unit']])}${field('People / rooms / vehicles / units','quantity',q.quantity??1,'number')}${field('Nights / days / repetitions','units',q.units??1,'number')}</div><div class="quote-preview" id="quote-preview"></div><button class="primary">Save quote / mark checked</button></form>`;
const partsHTML=partId?`<div class="add-row">${optButton('Back to whole option','option',`data-id="${id}"`)}</div>`:
 `<section class="editor-parts" aria-label="Option parts">
  ${item.parts?.length?`<h3>Parts of this option</h3>${item.parts.map(p=>`<article class="part">
   <div class="part-heading"><strong>${text(p.name)}</strong>${optButton('Edit part','part',`data-id="${id}" data-part="${p.id}"`)}</div>
   <p class="muted">${text(C.status(S,p))} · ${C.cost(S,p,fx()).unknown?'Quote needed':money(C.cost(S,p,fx()).amount)}</p>
  </article>`).join('')}`:''}
  <div class="add-row">${optButton('+ Add a part','add-part',`data-id="${id}"`)}</div>
 </section>`;
showEditor(partId?item.name:title(option),`${allowQuote?quoteHTML:partId?'<p class="muted">This leg is covered by the whole-journey quote. Clear that quote first to price legs separately.</p>':''}${partsHTML}${linkActions(partId?{...item,website:item.website||directLink(option)}:item,'option-link',id,partId||'')}<form id="option-details"><span class="badge ${C.booking(S,item)?'booked':''}">${text(C.status(S,item,group))}</span>${field(partId?'Part name':'Name for this occurrence (optional)','label',partId?item.name:option.label||'')}${select('Type','type',item.type,templates())}<div class="form-grid">${descriptors.map(f=>field(f.label,'field_'+f.key,fields[f.key]??'',f.kind)).join('')}</div>${field('Planning notes','notes',fields.notes||'','textarea')}${U.ideas[option.ideaId]?.notes?`<div class="shared-notes"><strong>Saved idea notes</strong><p>${text(U.ideas[option.ideaId].notes)}</p></div>`:''}<span class="save-status" data-editor-saved>Edits save automatically.</span></form><div class="add-row">${optButton('+ Custom field for this item','custom-item-field',`data-id="${id}" ${partId?`data-part="${partId}"`:''}`)}</div><details><summary>Quote history (${(item.quoteHistory||[]).length})</summary>${(item.quoteHistory||[]).map(q=>`<div class="history">${money(C.quoteTotal(q),q.currency)} · ${text(q.startDate||'Dates open')} · ${text(q.checkedAt||'Check date unknown')}</div>`).join('')||'<p class="muted">Previous quotes will stay here when replaced.</p>'}</details><h3 style="margin:20px 0 10px">Reservations & confirmations</h3>${C.booking(S,item)?bookingCard(C.booking(S,item)):`<div class="add-row">${optButton('Record booking','record-booking',`data-id="${id}" ${partId?`data-part="${partId}"`:''}`,'primary')}${optButton(item.confirmed?'Mark unconfirmed':'Confirm without booking','confirm-option',`data-id="${id}" ${partId?`data-part="${partId}"`:''}`)}</div>`}<h3 style="margin:20px 0 10px">Attachments</h3>${filesHTML(item.attachments||[])}<label>Attach ticket, confirmation or notes<input type="file" id="option-file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.ics,.docx"></label><div class="editor-actions">${!partId?optButton('Remove from this plan','remove-option',`data-id="${id}"`,'danger'):''}${!partId?optButton('Edit shared idea','idea',`data-id="${option.ideaId}"`):''}</div>`,'INDEPENDENT PLANNING DETAILS');
const saveItem=patch=>{if(partId){const parts=copy(S.options[id].parts),index=parts.findIndex(p=>p.id===partId);parts[index]={...parts[index],...patch};editEntity('options',id,{parts},'trip','Edit option part');}else editEntity('options',id,patch,'trip','Edit option');};
autosave(editor.querySelector('#option-details'),data=>{const currentItem=partId?S.options[id].parts.find(p=>p.id===partId):S.options[id],newFields={...currentItem.fields};for(const [k,v] of Object.entries(data))if(k.startsWith('field_'))newFields[k.slice(6)]=v;newFields.notes=data.notes;saveItem({...(partId?{name:data.label||item.name}:{label:data.label}),type:data.type,fields:newFields});render();});
const quoteForm=editor.querySelector('#quote-form');if(quoteForm){const preview=()=>{const data=formValues(quoteForm),value=C.quoteTotal(data);editor.querySelector('#quote-preview').innerHTML=`${text(data.basis==='total'?'Direct total':'Unit price × quantity × repetitions')}<strong>${value===null?'Quote needed':money(value,(data.currency||S.meta.currency).toUpperCase())}</strong><span class="muted">Save explicitly to replace the current quote.</span>`;};quoteForm.oninput=()=>{try{preview();}catch(_){editor.querySelector('#quote-preview').textContent='Enter a valid three-letter currency.';}};preview();quoteForm.onsubmit=e=>{e.preventDefault();if(!e.target.reportValidity())return;const data=formValues(e.target),current=partId?S.options[id].parts.find(p=>p.id===partId):S.options[id];if(!/^[A-Za-z]{3}$/.test(data.currency)){toast('Use a three-letter currency code.');return;}const next={...data,currency:data.currency.toUpperCase(),startDate:current.fields?.startDate||'',endDate:current.fields?.endDate||'',conditions:C.conditions(current.fields),checkedAt:new Date().toISOString()};saveItem({quote:next,quoteHistory:[...(current.quoteHistory||[]),...(current.quote? [copy(current.quote)]:[])]});toast('Quote saved.');render();openOption(id,partId);};}
editor.querySelector('#option-file').onchange=async e=>{const f=e.target.files[0];if(!f)return;const uploaded=await upload(f);if(uploaded){saveItem({attachments:[...(item.attachments||[]),uploaded]});openOption(id,partId);}};wireEditorActions();}
function filesHTML(files){return `<div class="file-list">${files.map(f=>`<a href="${attr(f.url)}" download>${text(f.name)} ↗</a>`).join('')||'<p class="muted">No files attached.</p>'}</div>`;}
async function upload(file){if(!navigator.onLine){toast('Connect to upload a new attachment. Downloaded attachments remain available offline.');return null;}try{const data=new FormData();data.append('file',file);const r=await requestAPI(`/api/planner/${tid}/files`,{method:'POST',body:data});if(!r.ok)throw Error('Upload failed. Use a supported file up to 10 MB.');return await r.json();}catch(e){toast(e.message);return null;}}
function newGroupRecord(stopId,type,from=null,to=null){
 const st=S.stops[stopId];
 return {id:uid(),scenarioId:sid,stopId:stopId||null,name:from?S.stops[from].name+' → '+S.stops[to].name:type==='hotel'?'Accommodation':'New decision',type,selectedId:null,allowance:null,notes:'',position:C.groups(S,sid).length,fromStopId:from,toStopId:to,startDate:st?.startDate||null,endDate:st?.startDate?C.datePlus(st.startDate,Number(st.nights||0)):null,archived:false};
}
function openGroup(id=null,stopId=null,type='hotel',from=null,to=null){const old=id&&S.groups[id],st=S.stops[old?.stopId||stopId];const record=old||newGroupRecord(stopId,type,from,to);showEditor(old?'Edit decision group':'Add a decision group',`<form id="group-form"><p class="muted">The group stays even if you remove all its options. Different option types can compete here.</p>${field('Label','name',record.name,'text','required maxlength="160"')}${select('Suggested type for new options','type',record.type,templates())}${select('Stop / scope','stopId',record.stopId||'',[['','Between stops / shared transport'],...C.stops(S,sid).map(s=>[s.id,s.name])])}<div class="form-grid">${field('Start date (optional)','startDate',record.startDate||'','date')}${field('End date (optional)','endDate',record.endDate||'','date')}</div>${select('Itinerary placement','placement',record.stopId?'auto':record.itineraryPlacement==='before'?'before':record.itineraryPlacement==='after'?'after:'+record.anchorStopId:'auto',[['auto','Automatic: route links, then travel dates'],['before','Before first stop (outbound journey)'],...C.stops(S,sid).map(st=>['after:'+st.id,'After '+st.name])])}${field('Allowance before an option is selected ('+S.meta.currency+')','allowance',record.allowance??'','number')}<p class="allowance-hint" data-group-allowance role="status"></p>${field('Notes','notes',record.notes||'','textarea')}<button class="primary">${old?'Save group':'Create empty group'}</button></form>${old?`<div class="editor-actions">${optButton('Remove group from plan','archive-group',`data-id="${id}"`,'danger')}</div>`:''}`);const allowanceInput=editor.querySelector('[name="allowance"]');
 const refreshAllowance=()=>{
  const g={...record,allowance:allowanceInput.value===''?null:allowanceInput.valueAsNumber};
  const selected=alive(S.options[g.selectedId]);
  const hint=editor.querySelector('[data-group-allowance]');
  hint.textContent=allowanceMessage(g,{...S.groups,[g.id]:g})||
   'An allowance counts only when no option is selected.';
  if(selected)hint.textContent+=' To change the amount counted, edit the selected option’s price or clear the selection.';
 };
 allowanceInput.oninput=refreshAllowance;
 refreshAllowance();
 editor.querySelector('form').onsubmit=e=>{e.preventDefault();const d=formValues(e.target),{placement,...data}=d,manual=placement!=='auto';addChanges([['groups',record.id,{...record,...data,stopId:manual?null:d.stopId||null,itineraryPlacement:placement==='before'?'before':placement.startsWith('after:')?'after':'auto',anchorStopId:placement.startsWith('after:')?placement.slice(6):null,startDate:d.startDate||null,endDate:d.endDate||null}]],'Edit decision group');editor.pendingSave=null;editor.close();render();};wireEditorActions();}
function placeSearchHTML(query=''){
 return `<div class="place-search">
 <label>Search for a city or town<input data-place-query value="${attr(query)}" maxlength="100" placeholder="Dublin"></label>
 <button type="button" class="small" data-find-place>Find map location</button>
 <p data-place-status class="muted" role="status"></p>
 <label hidden data-place-result-label>Matching place<select data-place-results></select></label>
 <p class="muted">Location search by <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>, using GeoNames data.</p>
 </div>`;
}
function wirePlaceSearch(form){
 const input=form.querySelector('[data-place-query]'),button=form.querySelector('[data-find-place]');
 const status=form.querySelector('[data-place-status]'),select=form.querySelector('[data-place-results]');
 let search=0;
 input.oninput=()=>{search++;select.replaceChildren();select.parentElement.hidden=true;status.textContent='';};
 button.onclick=async()=>{
  const query=input.value.trim(),request=++search;
  if(query.length<2){status.textContent='Enter a city or town name first.';return;}
  select.replaceChildren();select.parentElement.hidden=true;status.textContent='Finding matching places…';
  try{
   const response=await requestAPI('/api/places?name='+encodeURIComponent(query));
   if(!response.ok)throw Error();
   const data=await response.json();
   if(request!==search||!form.isConnected)return;
   select.add(new Option('Choose the matching place',''));
   for(const [index,place] of data.results.entries())select.add(new Option(place.label,String(index)));
   select.parentElement.hidden=!data.results.length;
   status.textContent=data.results.length?'Choose a result to fill the coordinates.':'No match found. Try a nearby city or town.';
   select.onchange=()=>{
    if(select.value==='')return;
    const place=data.results[Number(select.value)];
    form.elements.lat.value=place.lat;form.elements.lng.value=place.lng;
    if(form.elements.timeZone)form.elements.timeZone.value=place.timeZone;
    status.textContent='Map location set for '+place.label+'.';
    form.elements.lat.dispatchEvent(new Event('change',{bubbles:true}));
   };
  }catch(_){if(request===search&&form.isConnected)status.textContent='Place search is unavailable. You can save now and add a map location later.';}
 };
}
function openStop(id=null,afterSave){const old=id&&S.stops[id],previous=C.stops(S,sid).at(-1),st=old||{id:uid(),scenarioId:sid,name:'',location:'',position:C.stops(S,sid).length,startDate:previous?.startDate?C.datePlus(previous.startDate,Number(previous.nights||0)):activeScenario().startDate||null,nights:1,notes:'',lat:null,lng:null,archived:false};showEditor(old?'Edit '+st.name:'Add a stop',`<form id="stop-form"><p class="muted">A stop can be a city, region or any label that helps you plan.</p>${field('Stop name','name',st.name,'text','required maxlength="100"')}${field('Location / region','location',st.location||'')}<div class="form-grid">${field('Start date (optional)','startDate',st.startDate||'','date')}${field('Nights','nights',st.nights??1,'number','max="365"')}</div>${placeSearchHTML(st.location||st.name)}<div hidden>${field('Latitude (optional)','lat',st.lat??'','number','min="-90" max="90"')}${field('Longitude (optional)','lng',st.lng??'','number','min="-180" max="180"')}</div>${field('IANA time zone (optional)','timeZone',st.timeZone||'','text','placeholder="Europe/London"')}${field('Notes','notes',st.notes||'','textarea')}<button class="primary">${old?'Save stop':'Create stop'}</button></form>${old?`<div class="editor-actions">${optButton('Remove stop from plan','archive-stop',`data-id="${id}"`,'danger')}</div>`:''}`);editor.querySelector('form').onsubmit=e=>{e.preventDefault();const data=formValues(e.target),changes=[['stops',st.id,{...st,...data,nights:data.nights??1,startDate:data.startDate||null}]];if(!old){const gid=uid();changes.push(['groups',gid,{id:gid,scenarioId:sid,stopId:st.id,name:'Accommodation',type:'hotel',selectedId:null,allowance:null,position:0,notes:'',archived:false}]);}else{const delta=st.startDate&&data.startDate?C.dayNumber(data.startDate)-C.dayNumber(st.startDate):0;if(delta)changes.push(...shiftStopDetails(st,delta));}addChanges(changes,'Edit stop');editor.pendingSave=null;if(!afterSave)editor.close();render();afterSave?.(st.id);};wirePlaceSearch(editor.querySelector('#stop-form'));wireEditorActions();}
function shiftStopDetails(st,delta){const changes=[],gids=new Set(C.groups(S,st.scenarioId,st.id).map(g=>g.id));for(const d of vals(S.days).filter(d=>alive(d)&&d.stopId===st.id))changes.push(['days',d.id,{...d,date:C.datePlus(d.date,delta)||null}]);for(const o of vals(S.options).filter(o=>alive(o)&&gids.has(o.groupId))){const next=copy(o);for(const p of next.parts?.length?next.parts:[next])if(!C.booking(S,p))for(const k of ['startDate','endDate'])if(p.fields[k])p.fields[k]=C.datePlus(p.fields[k],delta);changes.push(['options',o.id,next]);}return changes;}
function openDay(id=null,stopId=null,afterSave){const old=id&&S.days[id],st=S.stops[old?.stopId||stopId],days=vals(S.days).filter(x=>alive(x)&&x.stopId===st?.id),d=old||{id:uid(),scenarioId:sid,stopId:st?.id||null,position:days.length,date:st?.startDate?C.datePlus(st.startDate,days.length):null,title:'',notes:'',archived:false};showEditor(old?'Edit day':'Plan a day',`<form id="day-form">${field('Title','title',d.title||'')}${select('Stop','stopId',d.stopId||'',[...(afterSave?[]:[['','Unassigned']]),...C.stops(S,sid).map(s=>[s.id,s.name])])}<div class="form-grid">${field('Relative day (starting at 1)','relativeDay',Number(d.position||0)+1,'number','required min="1" max="365"')}${field('Exact date (optional)','date',d.date||'','date')}</div>${field('Notes','notes',d.notes||'','textarea')}<button class="primary">Save day</button></form>${old?`<div class="editor-actions">${optButton('Remove day and keep ideas and costs','archive-day',`data-id="${id}"`,'danger')}</div>`:''}`);editor.querySelector('form').onsubmit=e=>{e.preventDefault();const data=formValues(e.target);addChanges([['days',d.id,{...d,title:data.title,notes:data.notes,stopId:data.stopId||null,position:Number(data.relativeDay)-1,date:data.date||null}]],'Edit day');editor.pendingSave=null;editor.close();render();afterSave?.(d.id);};
 if(!old){
  const form=editor.querySelector('#day-form');
  let edited=false;
  for(const input of [form.elements.relativeDay,form.elements.date])input.oninput=()=>{edited=true;};
  form.elements.stopId.onchange=()=>{
   if(edited)return;
   const stop=S.stops[form.elements.stopId.value];
   const count=vals(S.days).filter(day=>alive(day)&&day.stopId===stop?.id).length;
   form.elements.relativeDay.value=count+1;
   form.elements.date.value=stop?.startDate?C.datePlus(stop.startDate,count):'';
  };
 }
 wireEditorActions();
}
function openDayIdea(dayId){
 const day=S.days[dayId],options=vals(S.options).filter(o=>alive(o)&&o.scenarioId===day.scenarioId&&['activity','restaurant','idea'].includes(o.type));
 const used=new Set(options.map(o=>o.ideaId));
 const stop=S.stops[day.stopId];
 const ideas=tripIdeas().filter(i=>!used.has(i.id)&&canSchedule(i)).sort((a,b)=>Number(matchesStop(b,stop))-Number(matchesStop(a,stop)));
 options.sort((a,b)=>Number(S.groups[b.groupId]?.stopId===day.stopId)-Number(S.groups[a.groupId]?.stopId===day.stopId));
 const entries=[...options.map(o=>['option:'+o.id,title(o)+' · '+S.groups[o.groupId]?.name]),
  ...ideas.map(i=>['idea:'+i.id,i.name+(i.location?' · '+i.location:'')])];
 if(!entries.length){
  showEditor('No saved activities for this trip','<p>Add an activity to this day to save it in your trip ideas.</p><button type="button" class="primary" data-create-activity>Add activity</button>');
  editor.querySelector('[data-create-activity]').onclick=()=>openActivity(null,dayId);
  return;
 }
 simpleForm('Use a saved item',select('Item','item','',[['','Choose an item'],...entries],'required'),data=>{
  const [kind,id]=data.item.split(':');
  if(kind==='option'){openScheduleOption(id,dayId);return;}
  const existing=vals(S.activities).find(a=>alive(a)&&a.scenarioId===day.scenarioId&&a.ideaId===id);
  openActivity(existing?.id,dayId,id);
 });
}
function openScheduleOption(id,dayId=null){
 const option=S.options[id];
 if(!alive(option))return;
 const days=dayChoices(option.scenarioId);
 if(!days.length){startDay(S.groups[option.groupId]?.stopId||routeStopId,day=>openScheduleOption(id,day));return;}
 const existing=C.scheduledActivity(S,option),fields=option.fields||{};
 const time=existing?.time??fields.startTime??fields.departureTime??'';
 const blocks=(prefs().timeBlocks||[]).map(b=>[b.name,b.name]),block=existing?.timeBlock??fields.timeBlock??'';
 if(block&&!blocks.some(([name])=>name===block))blocks.push([block,block]);
 simpleForm('Schedule '+title(option),select('Day','dayId',dayId||existing?.dayId||days.find(([id])=>dayDate(S.days[id])===fields.startDate)?.[0]||'',
  [['','Choose a day'],...days],'required')+field('Exact local time (optional)','time',/^\d\d:\d\d$/.test(time)?time:'','time')
  +select('Time block','timeBlock',block,[['','Anytime'],...blocks]),data=>{
   addChanges([C.scheduleActivityChange(S,option,S.days[data.dayId],title(option),{...fields,startTime:data.time,timeBlock:data.timeBlock})],'Schedule item');
   editor.close();render();
  });
}
function openActivity(id=null,dayId=null,savedIdeaId=null){
 const old=id&&S.activities[id],idea=U.ideas[savedIdeaId];
 const a=old||{id:uid(),scenarioId:sid,dayId,ideaId:idea?.id,position:vals(S.activities).filter(x=>x.dayId===dayId).length,
  name:idea?.name||'',time:'',timeBlock:'Anytime',duration:null,notes:'',confirmed:false,archived:false};
 const linked=S.options[a.optionId],option=alive(linked)&&linked.scenarioId===a.scenarioId?linked:null,q=option?.quote||{amount:null,currency:S.meta.currency,basis:'total',quantity:1,units:1};
 const locked=option&&(C.booking(S,option)||option.parts?.length),moving=old&&dayId&&dayId!==a.dayId;
 const newQuote=`<div class="form-grid">${quoteAmountFields(q,'quote_','Estimated cost (optional)')}</div>${quoteFields(q,'quote_',false)}<p class="quote-preview" data-quote-total aria-live="polite"></p>
 <label class="check"><input type="checkbox" name="include" checked> Include this activity quote in the budget</label>`;
 const quoteForm=locked?`<p class="muted">This activity uses a reservation or multipart option. Open its details to edit the relevant price.</p>`:
 `<form id="activity-quote"><h3>Price quote</h3>${quoteFields(q)}
 ${!option?'<label class="check"><input type="checkbox" name="include" checked> Include this activity quote in the budget</label>':`<p class="muted">${S.groups[option.groupId]?.selectedId===option.id?'Included in budget.':'Quote only; select the linked option to include it in the budget.'}</p>`}
 <p class="quote-preview" id="activity-quote-preview"></p><button class="primary">Save price quote</button></form>`;
 const html=`${old&&!moving?linkActions(option||a,'activity-link',id):''}<form id="activity-form">${field('Name','name',a.name,'text','required maxlength="160"')}${select('Day','dayId',dayId||a.dayId||'',[['','Unscheduled'],...dayChoices(a.scenarioId)])}${old?'':`<div class="quick-price">${newQuote}</div>`}<div class="form-grid">${field('Exact local time (optional)','time',/^\d\d:\d\d$/.test(a.time||'')?a.time:'','time')}${select('Loose time block','timeBlock',a.timeBlock||'Anytime',[['','No block'],...(prefs().timeBlocks||[]).map(b=>[b.name,b.name])])}${field('Duration in hours (optional)','duration',a.duration??'','number')}</div>${field('Notes','notes',a.notes||'','textarea')}${C.itemNotes(a,U,S).filter(note=>note!==a.notes).map(note=>`<div class="shared-notes"><strong>Linked notes</strong><p>${text(note)}</p></div>`).join('')}<label class="label-row"><input name="confirmed" type="checkbox" ${a.confirmed?'checked':''}> Confirmed</label><span class="save-status">${moving?'Save to move this activity.':old?'Changes save when you finish a field.':'Save to add this activity to your plan.'}</span>${!old?`${linkField(idea?.website)}<button class="primary">Save activity</button>`:''}</form>${old&&!moving?quoteForm:''}${option?`<div class="add-row">${optButton('Linked option, quote history & booking','option',`data-id="${option.id}"`)}</div>`:''}${old?`<div class="editor-actions">${optButton('Remove from schedule','unschedule-activity',`data-id="${id}"`,'danger')}</div>`:''}`;
 const labels=new Map(dayChoices(a.scenarioId));
 const destination=id=>labels.get(id)||'Unscheduled';
 showEditor(moving?'Move '+a.name:old?'Edit activity':'Add activity',html,S.scenarios[a.scenarioId].name);
 if(moving){
  const selectDay=editor.querySelector('[name="dayId"]'),status=editor.querySelector('.save-status');
  const explain=()=>{status.textContent=destination(a.dayId)+' → '+destination(selectDay.value)+'. Save to move. You can undo this change.';};
  selectDay.addEventListener('change',explain);explain();
 }
 const details=editor.querySelector('#activity-form');
 if(!old)wireQuickPrice(details,'quote_');
 const activityChanges=data=>{
  const {website,quote_amount,quote_currency,quote_basis,quote_quantity,quote_units,include,...details}=data;
  const changes=[],current=S.activities[a.id]||a;let ideaId=current.ideaId;
  const activity={...current,...details};
  if(!ideaId){ideaId=uid();changes.push(['ideas',ideaId,{id:ideaId,name:data.name,type:'activity',originTripId:tid,location:S.stops[S.days[data.dayId]?.stopId]?.location||'',notes:data.notes,website:website??current.website??'',favorite:false,createdAt:new Date().toISOString(),archived:false},'user']);}
  activity.ideaId=ideaId;activity.dayId=data.dayId||null;
  if(current.dayId&&!activity.dayId){activity.time='';activity.timeBlock='';}
  if(!old&&idea&&website!==(idea.website||''))activity.website=website;
  changes.push(['activities',a.id,activity]);
  const linked=S.options[current.optionId],group=S.groups[linked?.groupId];
  if(alive(linked)&&group?.activityId===a.id&&!C.booking(S,linked)){
   const day=S.days[data.dayId],date=day?dayDate(day):linked.fields?.startDate||'';
   changes.push(['options',linked.id,{...linked,label:data.name,fields:{...linked.fields,startDate:date||'',startTime:data.time||'',notes:data.notes}}]);
   if(day&&group.stopId!==day.stopId)changes.push(['groups',group.id,{...group,stopId:day.stopId||null}]);
  }
  return changes;
 };
 const readQuote=(data,prefix='')=>({amount:data[prefix+'amount'],currency:data[prefix+'currency'].toUpperCase(),
  basis:data[prefix+'basis'],quantity:data[prefix+'quantity'],units:data[prefix+'units']});
 const save=data=>{addChanges(activityChanges(data),'Edit activity');render();};
 if(old&&!moving)autosave(details,save);
 else {
  if(old)details.insertAdjacentHTML('beforeend','<button class="primary">Save activity</button>');
  details.onsubmit=e=>{
   e.preventDefault();
   const data=formValues(details),changes=activityChanges(data);
   try{
    if(!old&&data.quote_amount!==null){
     const index=changes.findIndex(([collection])=>collection==='activities');
     const activity=changes[index][2];
     changes.splice(index,1,...C.activityQuoteChanges(S,activity,readQuote(data,'quote_'),data.include));
    }
    addChanges(changes,old?'Move activity':'Add activity');editor.close();render();
   }catch(error){toast(error.message);}
  };
 }
 const form=editor.querySelector('#activity-quote');
 if(form){
  const preview=()=>{const data=formValues(form),total=C.quoteTotal(data),out=editor.querySelector('#activity-quote-preview');try{out.textContent=total===null?'No price saved. A price in notes does not count toward the budget.':'Quote total: '+money(total,(data.currency||S.meta.currency).toUpperCase());}catch(_){out.textContent='Enter a three-letter currency code.';}};
  form.oninput=preview;preview();
  form.onsubmit=e=>{e.preventDefault();if(!details.reportValidity()||!form.reportValidity())return;try{
   const data=formValues(form),quote=readQuote(data);
   // Validate before creating anything; invalid quotes cannot leave partial activities.
   const draft={...S.activities[a.id],...formValues(details)};
   C.activityQuoteChanges(S,draft,quote,Boolean(data.include));
   editor.pendingSave?.();
   const current=S.activities[a.id],changes=current.ideaId?[]:activityChanges(formValues(details));
   const activity=changes.find(([collection])=>collection==='activities')?.[2]||current;
   addChanges([...changes,...C.activityQuoteChanges(S,activity,quote,Boolean(data.include))],'Save activity quote');
   editor.pendingSave=null;openActivity(a.id);render();toast('Price quote saved.');
  }catch(error){toast(error.message);}};
 }
 wireEditorActions();
}
function allocationsForm(allocations={}){const participants=[...vals(S.households).filter(alive),...vals(S.travelers).filter(alive)];return `<details><summary>Optional cost shares</summary><p class="muted">Allocate by household or traveler. Use percentages totaling 100, or leave all blank.</p><div class="form-grid">${participants.map(p=>field(p.name+' (%)','share_'+p.id,allocations[p.id]??'','number','max="100"')).join('')}</div>${!participants.length?'<p class="muted">Add travelers or households in Settings first.</p>':''}</details>`;}
function allocationsFrom(data){const shares=Object.fromEntries(Object.entries(data).filter(([k,v])=>k.startsWith('share_')&&v!==null&&v>0).map(([k,v])=>[k.slice(6),v]));const total=Object.values(shares).reduce((n,x)=>n+Number(x),0);if(total&&Math.abs(total-100)>.01)throw Error('Cost-share percentages must total 100.');return shares;}
function openBooking(id=null,optionId=null,partId=null,flight=null){const option=optionId&&S.options[optionId],part=partId&&option.parts.find(p=>p.id===partId),item=part||option,old=id&&S.bookings[id],record=old||{id:uid(),optionId,partId,name:part?.name||(option?title(option):''),fields:copy(item?.fields||{}),quote:copy(item?.quote||{amount:null,currency:S.meta.currency,basis:'total',quantity:1,units:1}),reference:'',balanceDue:null,cancellationDate:null,cancellation:'',attachments:copy(item?.attachments||[]),allocations:{},canceled:false};
 if(flight){
  record.name=flight.name;
  record.fields=contextGroup(flight.id,flight).fields;
 }
 showEditor(flight?'Record flight reservation':old?'Reservation details':'Record an actual booking',`<form id="booking-form">${flight?`<p>${text(flight.name)} · Enter one total for all travelers. This replaces the allowance in this plan. After saving, add a payment to record what you paid.</p>`:""}<p class="muted">This records a reservation you made elsewhere. It does not place, change or cancel a booking with a provider.</p>${field('Reservation name','name',record.name,'text','required maxlength="160"')}${field('Confirmation / booking reference','reference',record.reference||'')}<div class="form-grid">${field('Reserved start date','startDate',record.fields.startDate||'','date')}${field('Reserved end date','endDate',record.fields.endDate||'','date')}${field('Actual booked total','amount',C.quoteTotal(record.quote)??'','number')}${field('Original currency','currency',record.quote.currency||S.meta.currency,'text','required minlength="3" maxlength="3"')}${field('Remaining balance due date','balanceDue',record.balanceDue||'','date')}</div>${field('Cancellation deadline (optional)','cancellationDate',record.cancellationDate||'','date')}${field('Cancellation terms','cancellation',record.cancellation||'','textarea')}${allocationsForm(record.allocations)}<button class="primary">${old?'Save reservation':'Record booking'}</button></form><h3 style="margin:22px 0 10px">Tickets & confirmations</h3>${filesHTML(record.attachments)}${old?'<label>Attach file<input type="file" id="booking-file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.ics,.docx"></label>':''}${old?`<div class="editor-actions">${optButton('+ Payment / refund','payment',`data-booking="${id}"`)}${optButton(record.canceled?'Mark reservation active':'Mark canceled in Furlong','cancel-booking',`data-id="${id}"`,'danger')}</div>`:''}`,'REAL RESERVATION · SHARED ACROSS ALTERNATIVES');editor.querySelector('form').onsubmit=e=>{e.preventDefault();try{const d=formValues(e.target);if(!/^[A-Za-z]{3}$/.test(d.currency))throw Error('Use a three-letter currency.');const next={...record,name:d.name,reference:d.reference,balanceDue:d.balanceDue||null,cancellationDate:d.cancellationDate||null,cancellation:d.cancellation,fields:{...record.fields,startDate:d.startDate||'',endDate:d.endDate||''},quote:{...record.quote,amount:d.amount,basis:'total',currency:d.currency.toUpperCase(),quantity:1,units:1},allocations:allocationsFrom(d)},changes=[['bookings',record.id,next]];if(flight)linkFlight(S.groups[flight.id],next,changes);if(option){if(partId){const parts=copy(option.parts);parts.find(p=>p.id===partId).bookingId=record.id;changes.push(['options',option.id,{...option,parts}]);}else changes.push(['options',option.id,{...option,bookingId:record.id}]);const g=S.groups[option.groupId];changes.push(['groups',g.id,{...g,selectedId:option.id}]);}addChanges(changes,'Record reservation');editor.pendingSave=null;editor.close();render();if(flight)openBooking(record.id);}catch(e){toast(e.message);}};if(old)editor.querySelector('#booking-file').onchange=async e=>{if(!e.target.files[0])return;const uploaded=await upload(e.target.files[0]);if(uploaded){editEntity('bookings',id,{attachments:[...record.attachments,uploaded]},'trip','Attach confirmation');openBooking(id);}};wireEditorActions();}
function openPayment(bookingId=null,expenseId=null){const booking=S.bookings[bookingId],expense=S.expenses[expenseId],people=[...vals(S.households).filter(alive),...vals(S.travelers).filter(alive)];showEditor('Record payment or refund',`<form id="payment-form"><p class="muted">Booking status, cost shares and who paid are independent. Record the actual charge in your trip currency.</p>${select('Reservation / expense','target',bookingId?'b:'+bookingId:expenseId?'e:'+expenseId:'',[['','Choose…'],...vals(S.bookings).map(b=>['b:'+b.id,b.name]),...vals(S.expenses).filter(alive).map(e=>['e:'+e.id,e.name])],'required')}${select('Type','kind','payment',[['payment','Payment to provider'],['refund','Refund from provider']])}<div class="form-grid">${field('Amount in original currency','amount','','number','required')}${field('Original currency','currency',booking?.quote?.currency||expense?.currency||S.meta.currency,'text','required minlength="3" maxlength="3"')}${field('Actual amount charged / refunded ('+S.meta.currency+')','baseAmount','','number','required')}${field('Payment date','date',today(),'date','required')}</div>${select('Who paid / received refund','payerId','',[['','Unassigned'],...people.map(p=>[p.id,p.name])])}<button class="primary">Record payment</button></form>`);editor.querySelector('form').onsubmit=e=>{e.preventDefault();const d=formValues(e.target),[kind,target]=d.target.split(':'),id=uid();const original=kind==='b'?S.bookings[target]?.quote?.currency:S.expenses[target]?.currency;if(original&&d.currency.toUpperCase()!==original){toast('Use the reservation or expense currency ('+original+'). Record the actual charge separately.');return;}addChanges([['payments',id,{id,bookingId:kind==='b'?target:null,expenseId:kind==='e'?target:null,amount:d.amount,currency:d.currency.toUpperCase(),baseAmount:d.baseAmount,baseCurrency:S.meta.currency,date:d.date,payerId:d.payerId||null,refund:d.kind==='refund',archived:false}]],'Record payment');editor.pendingSave=null;editor.close();render();};}
function openExpense(id=null){const old=id&&S.expenses[id],record=old||{id:uid(),scenarioId:sid,name:'',amount:null,currency:S.meta.currency,category:'other',coveredByAllowance:false,allocations:{},archived:false};showEditor(old?'Edit expense':'Record expense',`<form id="expense-form">${field('Description','name',record.name,'text','required maxlength="160"')}<div class="form-grid">${field('Amount','amount',record.amount??'','number','required')}${field('Currency','currency',record.currency,'text','required minlength="3" maxlength="3"')}${field('Category','category',record.category||'other')}</div><label class="label-row"><input type="checkbox" name="coveredByAllowance" ${record.coveredByAllowance?'checked':''}> Already covered by an existing allowance</label>${allocationsForm(record.allocations)}<button class="primary">Save expense</button></form>${old?`<div class="editor-actions">${optButton('+ Record payment','payment',`data-expense="${id}"`)}${optButton('Remove expense','archive-expense',`data-id="${id}"`,'danger')}</div>`:''}`);editor.querySelector('form').onsubmit=e=>{e.preventDefault();try{const d=formValues(e.target);addChanges([['expenses',record.id,{...record,name:d.name,amount:d.amount,currency:d.currency.toUpperCase(),category:d.category,coveredByAllowance:d.coveredByAllowance,allocations:allocationsFrom(d)}]],'Record expense');editor.pendingSave=null;editor.close();render();}catch(e){toast(e.message);}};wireEditorActions();}
function openReimbursement(){const people=[...vals(S.households).filter(alive),...vals(S.travelers).filter(alive)].map(p=>[p.id,p.name]);showEditor('Record reimbursement',`<form id="reimbursement-form">${select('From','fromId','',people,'required')}${select('To','toId','',people,'required')}<div class="form-grid">${field('Amount','amount','','number','required')}${field('Currency','currency',S.meta.currency,'text','required minlength="3" maxlength="3"')}${field('Date','date',today(),'date','required')}</div><p class="muted">This transfer is tracked separately and does not add to the trip cost.</p><button class="primary">Record reimbursement</button></form>`);editor.querySelector('form').onsubmit=e=>{e.preventDefault();const d=formValues(e.target);if(d.fromId===d.toId){toast('Choose different people or households.');return;}const id=uid();addChanges([['reimbursements',id,{id,...d,currency:d.currency.toUpperCase(),archived:false}]],'Record reimbursement');editor.close();render();};}
function openTask(id=null){const old=id&&S.tasks[id],record=old||{id:uid(),name:'',scenarioId:sid,stopId:null,optionId:null,status:(prefs().taskStatuses||[])[0]||'To do',dueDate:null,notes:'',custom:{},archived:false};showEditor(old?'Edit task':'Add planning task',`<form id="task-form">${field('Task','name',record.name,'text','required maxlength="160"')}${select('Scope','scenarioId',record.scenarioId||'',[['','Whole trip'],...scenarios().map(s=>[s.id,s.name])])}${select('Linked stop (optional)','stopId',record.stopId||'',[['','None'],...vals(S.stops).filter(alive).map(s=>[s.id,s.name+' · '+S.scenarios[s.scenarioId].name])])}<div class="form-grid">${select('Status','status',record.status,(prefs().taskStatuses||['To do','In progress','Done']).map(s=>[s,s]))}${field('Due date (optional)','dueDate',record.dueDate||'','date')}</div>${field('Notes','notes',record.notes||'','textarea')}${(prefs().taskFields||[]).map(f=>field(f.label,'custom_'+f.key,record.custom?.[f.key]||'')).join('')}<button class="primary">Save task</button></form>${old?`<div class="editor-actions">${optButton('Remove task','archive-task',`data-id="${id}"`,'danger')}</div>`:''}`);describeTaskScope(editor.querySelector('#task-form'));editor.querySelector('form').onsubmit=e=>{e.preventDefault();const d=formValues(e.target),custom={...record.custom};for(const [k,v] of Object.entries(d))if(k.startsWith('custom_'))custom[k.slice(7)]=v;addChanges([['tasks',record.id,{...record,name:d.name,scenarioId:d.scenarioId||null,stopId:d.stopId||null,status:d.status,dueDate:d.dueDate||null,notes:d.notes,custom}]],'Edit task');editor.close();render();};wireEditorActions();}
function openPerson(collection,id=null){const old=id&&S[collection][id],record=old||{id:uid(),name:'',notes:'',householdId:null,archived:false};showEditor((old?'Edit ':'Add ')+(collection==='households'?'household':'traveler'),`<form id="person-form">${field('Name','name',record.name,'text','required maxlength="100"')}${collection==='travelers'?select('Household (optional)','householdId',record.householdId||'',[['','None'],...vals(S.households).filter(alive).map(h=>[h.id,h.name])]):''}${field('Notes','notes',record.notes||'','textarea')}<button class="primary">Save</button></form>${old?`<div class="editor-actions">${optButton('Archive','archive-person',`data-id="${id}" data-collection="${collection}"`,'danger')}</div>`:''}`);editor.querySelector('form').onsubmit=e=>{e.preventDefault();const d=formValues(e.target);addChanges([[collection,record.id,{...record,...d,householdId:d.householdId||null}]],'Edit '+collection);editor.close();render();};wireEditorActions();}
function openTemplate(id=null){const old=id&&U.templates[id],record=old||{id:'custom'+uid().slice(0,8),name:'',fields:[],summaryFields:[]};showEditor(old?'Customize '+record.name:'Create an item type',`<form id="template-form">${field('Type name','name',record.name,'text','required maxlength="80"')}<p class="muted">Default fields are optional. Check the fields you want to see in item summaries.</p><div id="template-fields">${record.fields.map((f,i)=>`<div class="part"><div class="form-grid">${field('Field label','label_'+i,f.label,'text','required')}${select('Input type','kind_'+i,f.kind,['text','textarea','number','date','time','url'].map(x=>[x,x]))}</div><label class="label-row"><input name="summary_${i}" type="checkbox" ${record.summaryFields.includes(f.key)?'checked':''}> Show in summaries</label><label class="label-row"><input name="remove_${i}" type="checkbox"> Remove from future defaults</label></div>`).join('')}</div><h3>New field (optional)</h3><div class="form-grid">${field('Label','newLabel','')}${select('Input type','newKind','text',['text','textarea','number','date','time','url'].map(x=>[x,x]))}</div><button class="primary">Save template</button></form>`);editor.querySelector('form').onsubmit=e=>{e.preventDefault();const d=formValues(e.target),fields=record.fields.filter((f,i)=>!d['remove_'+i]).map(f=>{const i=record.fields.indexOf(f);return {...f,label:d['label_'+i],kind:d['kind_'+i]};}),summaryFields=record.fields.filter((f,i)=>!d['remove_'+i]&&d['summary_'+i]).map(f=>f.key);if(d.newLabel){const key='custom'+uid().slice(0,10);fields.push({key,label:d.newLabel,kind:d.newKind});}addChanges([['templates',record.id,{...record,name:d.name,fields,summaryFields},'user']],'Customize type template');editor.close();render();};}
function openScenario(id=sid,isNew=false){const record=isNew?{id:uid(),name:'',startDate:null,budget:20000,foodAllowance:0,archived:false}:S.scenarios[id];showEditor(isNew?'New itinerary alternative':'Edit '+record.name,`<form id="scenario-form">${field('Name','name',record.name,'text','required maxlength="100"')}${field('Trip start date (optional)','startDate',record.startDate||'','date')}<div class="form-grid">${field('Budget ceiling ('+S.meta.currency+')','budget',record.budget,'number','required')}</div>${!isNew?'<label class="check"><input type="checkbox" name="shiftAll"> Also shift every flexible stop, day and option to match the new start date</label>':''}<div id="shift-preview" class="quote-preview">Changing the start date will not move existing itinerary days or reservations.</div><button class="primary">${isNew?'Create alternative':'Save alternative'}</button></form>${!isNew?`<div class="editor-actions">${optButton('Archive alternative','archive-scenario',`data-id="${id}"`,'danger')}</div>`:''}`);const form=editor.querySelector('form');const updatePreview=()=>{const d=form.elements.startDate.value,shift=form.elements.shiftAll?.checked,preview=shift&&!isNew?C.previewScenarioShift(S,id,d||null):null,box=editor.querySelector('#shift-preview');if(!preview||!preview.delta){box.textContent=shift?'No date shift is needed.':'Only the scenario start date changes. Existing dates stay as entered.';return;}const counts={};for(const entry of preview.details)counts[entry.kind]=(counts[entry.kind]||0)+1;box.replaceChildren();const heading=document.createElement('strong');heading.textContent=(preview.delta>0?'+':'')+preview.delta+' days · '+preview.details.length+' dated records move';box.append(heading);const summary=document.createElement('p');summary.textContent=Object.entries(counts).map(([kind,n])=>n+' '+kind).join(', ')||'No flexible dates to move';box.append(summary);const list=document.createElement('details');const label=document.createElement('summary');label.textContent='Review exact date changes';list.append(label);for(const item of preview.details){const p=document.createElement('p');p.textContent=item.label+': '+item.dates.map(d=>d.before+' → '+d.after).join(', ');list.append(p);}box.append(list);if(preview.held.length){const held=document.createElement('p');held.textContent=preview.held.length+' booked or confirmed option(s) retain their dates.';box.append(held);}for(const warning of preview.warnings){const p=document.createElement('p');p.textContent=warning;box.append(p);}};form.elements.startDate.onchange=updatePreview;if(form.elements.shiftAll)form.elements.shiftAll.onchange=updatePreview;form.onsubmit=e=>{e.preventDefault();const d=formValues(e.target),shift=Boolean(form.elements.shiftAll?.checked);const preview=shift&&!isNew?C.previewScenarioShift(S,id,d.startDate||null):null;if(preview?.delta&&!window.confirm('Apply '+preview.details.length+' date changes ('+(preview.delta>0?'+':'')+preview.delta+' days)? '+preview.held.length+' booked/confirmed option(s) will retain their dates.'))return;let changes=isNew?[['scenarios',record.id,{...record,...d,startDate:d.startDate||null}]]:shift?preview.changes:[['scenarios',id,{...S.scenarios[id],startDate:d.startDate||null}]];changes[0][2]={...changes[0][2],name:d.name,budget:d.budget};delete changes[0][2].shiftAll;addChanges(changes,'Edit itinerary alternative');sid=record.id;editor.close();render();};wireEditorActions();}
function duplicateScenario(id){const source=S.scenarios[id],newId=uid(),changes=[['scenarios',newId,{...copy(source),id:newId,name:source.name+' copy',legacyId:null}]],map=new Map();for(const col of ['stops','groups','options','days','activities','tasks','expenses'])for(const entity of vals(S[col]).filter(x=>x.scenarioId===id)){const nid=uid();map.set(entity.id,nid);changes.push([col,nid,{...copy(entity),id:nid,scenarioId:newId}]);}for(const [col,nid,entity] of changes.slice(1))for(const key of ['stopId','fromStopId','toStopId','anchorStopId','groupId','selectedId','dayId','optionId','activityId'])if(map.has(entity[key]))entity[key]=map.get(entity[key]);addChanges(changes,'Duplicate alternative');sid=newId;render();toast('Alternative copied. Planning details are independent; actual bookings remain shared.');}
function openCopyOption(id){
 const o=S.options[id],targets=C.copyOptionDestinations(S,id),sourceGroup=S.groups[o?.groupId],sourceStop=S.stops[sourceGroup?.stopId];
 if(!targets.length){showEditor('Copy option','<p>No other current itinerary is available. Create an alternative in Trip settings, then copy this option.</p>');return;}
 showEditor('Copy '+title(o),`<form id="copy-option-form">
 ${select('Destination itinerary','scenarioId','',[['','Choose an itinerary'],...targets.map(t=>[t.scenario.id,t.scenario.name+(t.scenario.id===S.meta.activeScenario?' · Active plan':'')+(t.scenario.startDate?' · '+shortDate(t.scenario.startDate):'')])],'required')}
 <div id="copy-location"></div><div id="copy-group"></div>
 <p class="muted">The copy keeps its dates, quote, notes and links. Review them for the destination itinerary. Planning edits are independent; actual reservation references remain shared.</p>
 <p id="copy-preview" class="quote-preview" role="status" aria-live="polite">Choose where this option belongs.</p>
 <button class="primary" disabled>Copy option</button></form>`);
 const form=editor.querySelector('form'),locationBox=editor.querySelector('#copy-location'),groupBox=editor.querySelector('#copy-group'),preview=editor.querySelector('#copy-preview'),submit=form.querySelector('button');
 const target=()=>targets.find(t=>t.scenario.id===form.elements.scenarioId.value);
 const location=()=>target()?.locations.find(l=>l.id===form.elements.stopId?.value);
 const updatePreview=()=>{
  const t=target(),loc=location(),g=loc?.groups.find(g=>g.id===form.elements.groupId?.value),name=g?.name||form.elements.newGroupName?.value.trim();
  submit.disabled=!t||!loc||!name;
  preview.textContent=t&&loc&&name?`${t.scenario.name} → ${loc.name} → ${name}. Copied dates: ${dateSpan(o.fields?.startDate,o.fields?.endDate)||'Dates open'}.`:'Choose where this option belongs.';
 };
 const updateNewGroup=()=>{
  const creating=form.elements.groupId?.value==='';
  const label=groupBox.querySelector('[data-new-group]');label.hidden=!creating;
  form.elements.newGroupName.disabled=!creating;form.elements.newGroupName.required=creating;updatePreview();
 };
 const updateGroups=()=>{
  const loc=location();if(!loc){groupBox.innerHTML='';updatePreview();return;}
  const defaultName=sourceGroup?.name||'Copied options';
  groupBox.innerHTML=select('Destination group','groupId',loc.preferredGroupId,[...loc.groups.map(g=>[g.id,g.name+(g.type===o.type?' · Matching type':' · '+(U.templates[g.type]?.name||g.type))]),['','Create a new group…']])+
   `<div data-new-group>${field('New group name','newGroupName',defaultName,'text','maxlength="100"')}</div>`;
  form.elements.groupId.onchange=updateNewGroup;form.elements.newGroupName.oninput=updatePreview;updateNewGroup();
 };
 form.elements.scenarioId.onchange=()=>{
  const t=target();if(!t){locationBox.innerHTML='';groupBox.innerHTML='';updatePreview();return;}
  const match=sourceStop?t.locations.find(l=>l.stop&&(l.stop.location||l.name).toLowerCase()===(sourceStop.location||sourceStop.name).toLowerCase()):t.locations.find(l=>!l.stop);
  locationBox.innerHTML=select('City / destination','stopId',match?.id??t.locations[0].id,t.locations.map(l=>[l.id,l.name+(l.stop?.startDate?' · '+dateSpan(l.stop.startDate,C.datePlus(l.stop.startDate,Number(l.stop.nights||0))):'')]));
  form.elements.stopId.onchange=updateGroups;updateGroups();
 };
 form.onsubmit=e=>{
  e.preventDefault();if(!form.reportValidity())return;
  try{const d=formValues(form);addChanges(C.copyOptionChanges(S,id,d.scenarioId,d.stopId,d.groupId,d.newGroupName||''),'Copy option');editor.close();render();toast('Option copied to '+S.scenarios[d.scenarioId].name+'.');}
  catch(error){toast(error.message);}
 };
}
function openCopyStop(id){const st=S.stops[id];showEditor('Copy '+st.name,`<form id="copy-stop">${select('Destination alternative','scenarioId','',scenarios().filter(s=>s.id!==st.scenarioId).map(s=>[s.id,s.name]),'required')}<p class="muted">Copies days, activities, groups and options. Planning details become independent; real booking references stay shared.</p><button class="primary">Copy stop</button></form>`);editor.querySelector('form').onsubmit=e=>{e.preventDefault();const target=formValues(e.target).scenarioId;if(!target){toast('Create another alternative first.');return;}const nid=uid(),changes=[['stops',nid,{...copy(st),id:nid,scenarioId:target,position:C.stops(S,target).length}]],map=new Map([[id,nid]]),gs=C.groups(S,st.scenarioId,id);for(const g of gs){const gid=uid();map.set(g.id,gid);changes.push(['groups',gid,{...copy(g),id:gid,scenarioId:target,stopId:nid}]);for(const o of C.options(S,g.id)){const oid=uid();map.set(o.id,oid);changes.push(['options',oid,{...copy(o),id:oid,scenarioId:target,groupId:gid}]);}}for(const d of vals(S.days).filter(x=>alive(x)&&x.stopId===id)){const did=uid();changes.push(['days',did,{...copy(d),id:did,scenarioId:target,stopId:nid}]);for(const a of vals(S.activities).filter(x=>alive(x)&&x.dayId===d.id)){const aid=uid();map.set(a.id,aid);changes.push(['activities',aid,{...copy(a),id:aid,scenarioId:target,dayId:did,optionId:map.get(a.optionId)||null}]);}}for(const [col,id,item] of changes)if(col==='groups'){if(map.has(item.selectedId))item.selectedId=map.get(item.selectedId);if(item.activityId)item.activityId=map.get(item.activityId)||null;}addChanges(changes,'Copy stop');editor.close();render();toast('Stop copied.');};}
function moveStop(id,newPosition){const ss=C.stops(S,sid),from=ss.findIndex(s=>s.id===id);if(from<0)return;const moved=ss.splice(from,1)[0];ss.splice(Math.max(0,Math.min(Number(newPosition),ss.length)),0,moved);const changes=[];let cursor=activeScenario().startDate||ss.find(s=>s.startDate)?.startDate||null;for(let i=0;i<ss.length;i++){const st=ss[i],newStart=cursor;if(st.startDate&&newStart){const delta=C.dayNumber(newStart)-C.dayNumber(st.startDate);if(delta)changes.push(...shiftStopDetails(st,delta));}changes.push(['stops',st.id,{...st,position:i,startDate:newStart}]);if(cursor)cursor=C.datePlus(cursor,Number(st.nights||0));}for(const g of transfers()){if(g.fromStopId||g.toStopId){const fromIndex=ss.findIndex(s=>s.id===g.fromStopId),toIndex=ss.findIndex(s=>s.id===g.toStopId);if(toIndex!==fromIndex+1)changes.push(['groups',g.id,{...g,needsRouteReview:true}]);}}addChanges(changes,'Move whole stop');render();toast('Whole stop moved. Review affected journeys and provisional quotes.');}
function openMoveStop(id){const ss=C.stops(S,sid);showEditor('Move '+S.stops[id].name,`<form id="move-stop">${select('Position in the journey','position',ss.findIndex(s=>s.id===id),ss.map((s,i)=>[i,(i+1)+' · '+s.name]))}<p class="muted">Its days and flexible plans move with it. Booked dates stay fixed. Existing transport routes are preserved for review.</p><button class="primary">Move stop</button></form>`);editor.querySelector('form').onsubmit=e=>{e.preventDefault();moveStop(id,formValues(e.target).position);editor.close();};}
function pickIdea(groupId,ideaId=null){
 if(!ideaId){
  const stop=S.stops[S.groups[groupId]?.stopId];
  const ideas=tripIdeas().sort((a,b)=>Number(matchesStop(b,stop))-Number(matchesStop(a,stop)));
  if(!ideas.length){toast('Save an idea first, or use Add option to enter it here.');return;}
  simpleForm('Choose a saved idea',select('Idea','ideaId','',[['','Choose an idea'],...ideas.map(i=>[i.id,i.name+' · '+(i.location||i.type)])],'required'),
   data=>openAddIdea(groupId,data.ideaId));
  return;
 }
 showEditor('Use this idea',`<form id="assign-idea">${select('Itinerary alternative','scenarioId',sid,scenarios().map(s=>[s.id,s.name]))}
 <div id="assign-groups"></div><button class="primary">Continue to option details</button></form>`);
 const form=editor.querySelector('#assign-idea');
 const showGroups=()=>{
  const groups=C.groups(S,form.elements.scenarioId.value).filter(g=>!g.stopId||alive(S.stops[g.stopId]));
  form.querySelector('#assign-groups').innerHTML=select('Decision group','groupId',groupId||'',
   [['','Choose a group'],...groups.map(g=>[g.id,(S.stops[g.stopId]?.name||'Trip-wide')+' · '+g.name])],'required');
 };
 form.elements.scenarioId.onchange=showGroups;
 showGroups();
 form.onsubmit=e=>{e.preventDefault();openAddIdea(form.elements.groupId.value,ideaId);};
}
let showUnused=false;
function unusedHTML(){const removed=vals(S.options).filter(o=>o.archived);return `<div class="section-title"><div><h2>Removed options across this trip</h2><p>Removed options keep their dates, quotes and notes. Restore them into any current decision group.</p></div>${optButton('General collection','unused-toggle')}</div><div class="idea-list">${removed.map(o=>`<article class="booking-card"><h3>${text(title(o))}</h3><p class="muted">${text(S.scenarios[o.scenarioId]?.name)} · ${text(dateSpan(o.fields?.startDate,o.fields?.endDate))} · ${C.quoteTotal(o.quote)===null?'Quote needed':money(C.quoteTotal(o.quote),o.quote.currency)}</p><div class="add-row">${optButton('Restore / move to group','restore-option',`data-id="${o.id}"`)}</div></article>`).join('')||empty('No removed options','Options you remove from plans will remain here, with their research intact.')}</div>`;}
function wireEditorActions(){for(const button of editor.querySelectorAll('[data-action]'))button.onclick=e=>{e.preventDefault();dispatch(button).catch(err=>toast(err.message));};}
function simpleForm(heading,html,save){showEditor(heading,`<form id="simple-form">${html}<button class="primary">Save</button></form>`);editor.querySelector('form').onsubmit=async e=>{e.preventDefault();try{await save(formValues(e.target));}catch(err){toast(err.message);}};}
// Assemble a separate printable document from public itinerary fields only.
function summaryRoute(route,includeCosts){
 const stops=C.stops(S,route.id);
 const blocks=stops.map(st=>{
  const {days}=P.stopItinerary(S,route.id,st.id);
  const rows=days.map(({day,activities,groups},index)=>{
   const items=activities.slice().sort((a,b)=>activityOrder(a.activity,b.activity))
    .map(({activity:a})=>[a.time||a.timeBlock,a.name].filter(Boolean).join(' · '));
   for(const {group,options} of groups){
    const choice=options.find(o=>o.id===group.selectedId);
    if(choice)items.push(title(choice));
   }
   return `<div><b>${text(dayDate(day)||'Day '+(index+1))}</b>${items.length?'<ul>'+items.map(name=>'<li>'+text(name)+'</li>').join('')+'</ul>':' · Open day'}</div>`;
  });
  return `<h3>${text(st.name)}${st.nights!=null?' · '+text(st.nights)+(Number(st.nights)===1?' night':' nights'):''}</h3>${rows.join('')||text(st.startDate||'Dates open')}`;
 });
 const travel=C.groups(S,route.id).map(g=>S.options[g.selectedId]).filter(o=>alive(o)&&['flight','transport','hotel','castle','accommodation'].includes(o.type));
 const travelRows=travel.map(o=>`<li>${text([o.fields?.startDate,title(o)].filter(Boolean).join(' · '))}</li>`).join('');
 let costs='';
 if(includeCosts){
  const b=C.budget(S,route.id,fx());
  costs=`<p>Group estimate · ${text(money(b.amount))} ${text(S.meta.currency)}${b.unknown?' · Incomplete, unknown costs excluded':''}${b.provisional?' · Provisional quotes':''}</p>`;
 }
 return `<section><h2>${text(route.name)}</h2>${costs}${blocks.join('')||'<p>No stops yet</p>'}${travelRows?'<h3>Selected stays and transport</h3><ul>'+travelRows+'</ul>':''}</section>`;
}
function openTripSummary(){
 const routes=scenarios();
 showEditor('Preview trip summary',`<p>Check names and activities before sharing. Private notes, attachments and reservation codes are omitted.</p>
 ${select('Include','summary-route',sid,[...routes.map(r=>[r.id,r.name]),['*','All itineraries']])}
 <label class="check"><input type="checkbox" id="summary-costs"> Include group estimates for authorized readers</label>
 <iframe title="Trip summary preview" id="summary-frame"></iframe>
 <button type="button" class="primary" id="print-summary" disabled>Print or save PDF</button>`);
 const frame=editor.querySelector('iframe'),print=editor.querySelector('#print-summary');
 const picker=editor.querySelector('select'),costs=editor.querySelector('#summary-costs');
 function refresh(){
  print.disabled=true;
  const chosen=routes.filter(r=>picker.value==='*'||r.id===picker.value);
  frame.onload=()=>{print.disabled=false;};
  frame.srcdoc=`<!doctype html><html lang="en"><meta charset="utf-8"><title>Trip summary</title>
  <style>body{font:15px/1.5 system-ui;color:#142c42;padding:1em;overflow-wrap:anywhere}h2{border-bottom:2px solid #b38e43}h2,h3{break-after:avoid}div,li{break-inside:avoid}ul{margin-top:0}section+section{break-before:page}</style>
  <h1>${text(S.meta.name)}</h1>${chosen.map(r=>summaryRoute(r,costs.checked)).join('')}</html>`;
 }
 picker.onchange=costs.onchange=refresh;
 print.onclick=()=>frame.contentWindow.print();
 refresh();
}

async function dispatch(el){const a=el.dataset.action,id=el.dataset.id,part=el.dataset.part;
if(a==='skip-guide'){planPreference('skipSetup',true);render();return;}
if(a==='first-day'){startDay(routeStopId,jumpToDay);return;}
if(a==='review-prices'){
 setView('budget');
 const warning=app.querySelector('.pg-warning');
 if(warning){warning.open=true;warning.querySelector('summary').focus();}
 return;
}
if(a==='quick-day'){chooseIdeaDay(id,el.dataset.option);return;}
if(a==='show-journeys'){
 const longest=P.travelDurations(S,id).longest;
 if(!longest)return;
 const rows=C.groups(S,id).map(g=>{
  const o=S.options[g.selectedId];
  if(!alive(o)||!['flight','transport'].includes(o.type))return '';
  const legs=o.parts?.length?o.parts.filter(alive):[o];
  if((legs[0]?.fields?.startDate||o.fields?.startDate||g.startDate)!==longest.date)return '';
  return `<h3>${text(title(o))}</h3>${legs.map(leg=>{
   const f=leg.fields||{},hours=C.duration(leg);
   return `<p>${text([f.mode,f.origin,f.destination,f.departureTime,Number.isFinite(hours)&&hours>0?durationLabel(hours):'Time unknown'].filter(Boolean).join(' · '))}</p>`;
  }).join('')}`;
 }).join('');
 showEditor('Longest travel day',`<p>${text(longest.date)} · ${durationLabel(longest.hours)} recorded. Elapsed time can include connections.</p>${rows}`,S.scenarios[id].name);
 return;
}
if(a==='compare-section'){
 compareSection=id;render();
 app.querySelector('[data-action="compare-section"][aria-pressed="true"]')?.focus({preventScroll:true});
 return;
}
if(a==='compare-open'){sid=id;routeStopId='';routeJumpId='';resetMapScope();try{localStorage.setItem('furlong.lastScenario.'+tid,id);}catch(_){}setView('plan');return;}
if(a==='task-done'){const task=S.tasks[id];if(alive(task)&&(!task.scenarioId||task.scenarioId===sid))editEntity('tasks',id,{status:'Done'},'trip','Complete task');render();return;}
if(a==='budget-start'){budgetTrial={sid,choices:{},extras:[],food:null};render();return;}
if(a==='budget-apply'){applyBudgetTrial();return;}
if(a==='budget-discard'){budgetTrial=null;render();return;}
if(a==='budget-remove-extra'){budgetTrial.extras.splice(Number(el.dataset.index),1);render();return;}
if(a==='budget-edit-extra'){const i=Number(el.dataset.index),item=budgetTrial.extras[i];if(!item)return;simpleForm('Edit what-if',field('Description','name',item.name,'text','required')+field('Difference','amount',item.amount,'number','required'),d=>{budgetTrial.extras[i]={name:d.name,amount:Number(d.amount)};editor.close();render();});return;}
if(a==='view'){if(el.dataset.view==='map')resetMapScope();if(el.dataset.view==='ideas')showUnused=false;setView(el.dataset.view);return;}
if(a==='scenario'){sid=id;routeStopId='';routeJumpId='';resetMapScope();try{localStorage.setItem('furlong.lastScenario.'+tid,id);}catch(_){}render();restorePlace();return;}
if(a==='jump'){
 if(el.closest('.city-shortcuts')){jumpToDay(id);return;}
 if(planMapOpen&&matchMedia('(max-width:1099px)').matches){planMapOpen=false;mapOriginKey=mapFocusKey='';}
 jump(id);return;
}
if(a==='route-stop'){goToRouteStop(id);return;}
if(a==='plan-layout'){planMapOpen=el.dataset.layout==='map';if(!planMapOpen){mapFocusKey='';mapOriginKey='';}render();return;}
if(a==='map-overview'||a==='map-all'){resetMapScope();mapAllPlaces=a==='map-all';render();return;}
if(a==='map-full'||a==='map-list'){
 const full=a==='map-full';
 if(full)mapFull=!mapFull;else mapList=!mapList;
 app.querySelector('.map-workbench').classList.toggle('map-expanded',mapFull);
 app.querySelector('.address-map').classList.toggle('no-list',!mapList);
 el.textContent=full?(mapFull?'Exit full screen':'Full screen'):(mapList?'Hide list':'Show list');
 if(!full)el.setAttribute('aria-expanded',String(mapList));
 mapInstance?.invalidateSize({animate:false});return;
}
if(a==='close-map'){closeItineraryMap();return;}
if(a==='collapse-cities'){for(const node of app.querySelectorAll('.plan-timeline > .stop > details,.plan-timeline > .transfer > details')){node.open=false;planDisclosures.set(node.dataset.planDisclosure,false);}return;}
if(a==='map-focus'){focusOnMap(el.dataset.key);return;}
if(a==='map-select'){selectMapPoint(el.dataset.key,{fromUser:true});return;}
if(a==='map-address'){openMapAddress(el.dataset.key);return;}
if(a==='cancel-map-pin'){mapPinTarget=null;render();return;}
if(a==='density'){editEntity('preferences','display',{density:el.dataset.value},'user','Change view density');render();return;}
if(a==='undo'){undoLast();return;}
if(a==='option'||a==='part'){openOption(id,part);return;}
if(a==='add-idea'){openAddIdea();return;}
if(a==='add-option'){openAddIdea(el.dataset.group);return;}
if(a==='idea'){openIdea(id);return;}
if(a==='use-idea'){pickIdea(null,id);return;}
if(a==='pick-idea'){pickIdea(el.dataset.group);return;}
if(a==='favorite'){editEntity('ideas',id,{favorite:!U.ideas[id].favorite},'user','Favorite idea');render();return;}
if(a==='filter-favorites'){ideaFavorites=!ideaFavorites;render();return;}
if(a==='trip-summary'){openTripSummary();return;}
if(a==='all-ideas'||a==='clear-ideas'){clearTimeout(document.getElementById('idea-search')?.timer);if(a==='all-ideas')ideaScope='all';ideaCity='';ideaSearch='';ideaType='';ideaStatus='';ideaFavorites=false;render();return;}
if(a==='idea-layout'){ideaList=el.dataset.layout==='list';render();return;}
if(a==='unused-toggle'){showUnused=!showUnused;render();return;}
if(a==='select'||a==='unselect'){
 const selecting=a==='select',gid=selecting?S.options[id].groupId:id,g=S.groups[gid];
 const before=g.allowance!=null?C.budget(S,sid,fx()):null;
 editEntity('groups',gid,{selectedId:selecting?id:null},'trip',selecting?'Select option':'Clear selection');
 render();
 if(before){
  const after=C.budget(S,sid,fx()),delta=Math.round((after.amount-before.amount)*100)/100;
  const message=after.unknown!==before.unknown?'Check missing prices.':delta===0?'Trip total unchanged.':
   `Trip total ${delta>0?'increased':'decreased'} by ${money(Math.abs(delta))}.`;
  toast((selecting?'Option replaces allowance. ':'Allowance restored. ')+message);
 }
 return;
}
if(a==='group'){openGroup(id);return;}
if(a==='new-stay'){openAddIdea(null,null,newGroupRecord(el.dataset.stop,'hotel'));return;}
if(a==='add-group'){openGroup(null,el.dataset.stop||null,el.dataset.type||'idea');return;}
if(a==='add-connection'){openGroup(null,null,'transport',el.dataset.from,el.dataset.to);return;}
if(a==='stop'){openStop(id);return;}
if(a==='add-stop'){openStop();return;}
if(a==='move-stop'){openMoveStop(id);return;}
if(a==='copy-stop'){openCopyStop(id);return;}
if(a==='add-day'){openDay(null,el.dataset.stop);return;}
if(a==='day'){openDay(id);return;}
if(a==='day-idea'){openDayIdea(el.dataset.day);return;}
if(a==='plan-activity'){
 const day=firstPlanDay();
 if(day)openActivity(null,day.id);
 else openDay(null,C.stops(S,sid)[0]?.id);
 return;
}
if(a==='add-activity'){openActivity(null,el.dataset.day);return;}
if(a==='activity'){openActivity(id);return;}
if(a==='task'){openTask(id);return;}
if(a==='add-task'){openTask();return;}
if(a==='task-layout'){taskBoard=!taskBoard;render();return;}
if(a==='record-booking'){openBooking(null,id,part);return;}
if(a==='overview-stop'){jump(id);return;}
if(a==='reserve-flight'){if(emptyFlight(S.groups[id]))openBooking(null,null,null,S.groups[id]);return;}
if(a==='new-reservation'){startReservation();return;}
if(a==='booking'){openBooking(id);return;}
if(a==='payment'){openPayment(el.dataset.booking,el.dataset.expense);return;}
if(a==='expense'){openExpense(id);return;}
if(a==='add-expense'){openExpense();return;}
if(a==='reimbursement'){openReimbursement();return;}
if(a==='traveler'||a==='add-traveler'){openPerson('travelers',id);return;}
if(a==='household'||a==='add-household'){openPerson('households',id);return;}
if(a==='template'||a==='new-template'){openTemplate(id);return;}
if(a==='settings-section'){view='settings';settingsTab=el.dataset.section;render();window.scrollTo({top:0,behavior:'instant'});return;}
if(a==='scenario-settings'){openScenario(id||sid);return;}
if(a==='new-scenario'){openScenario(null,true);return;}
if(a==='duplicate-scenario'){duplicateScenario(id);return;}
if(a==='activate-scenario'){editEntity('meta','trip',{activeScenario:id},'trip','Choose active travel plan');toast('Active travel plan changed. Other alternatives are preserved.');render();return;}
if(a==='travel-today'||a==='travel-whole'||a==='travel-upcoming'){travelWhole=a==='travel-upcoming'?'upcoming':a==='travel-whole';render();return;}
if(a==='copy-address'){try{await navigator.clipboard.writeText(el.dataset.address||'');toast('Address copied.');}catch(_){toast(el.dataset.address||'No address saved.');}return;}
if(a==='dismiss'){const n=C.notices(S,U,sid,fx())[Number(el.dataset.index)],did=uid();if(n){addChanges([['dismissals',did,{id:did,signature:n.id,reason:'Intentional / dismissed',createdAt:new Date().toISOString()}]],'Dismiss notice');render();}return;}
if(a==='notice'){const n=C.notices(S,U,sid,fx())[Number(el.dataset.index)];if(!n)return;
 if(n.optionId)openOption(n.optionId);
 else if(n.dayId)jumpToDay(n.dayId);
 else if(n.groupId&&!C.options(S,n.groupId).length)openAddIdea(n.groupId);
 else jump(n.groupId||n.target);
 return;}
if(a==='confirm-option'){const o=S.options[id];if(part){const parts=copy(o.parts),p=parts.find(x=>x.id===part);p.confirmed=!p.confirmed;editEntity('options',id,{parts},'trip','Confirm option part');}else editEntity('options',id,{confirmed:!o.confirmed},'trip','Confirm option');openOption(id,part);render();return;}
if(a==='add-part'){
 const fields=field('Part name','name','','text','required')+select('Type','type','transport',templates());
 simpleForm('Add a part',fields,data=>{
  const option=S.options[id];
  if(!alive(option))throw Error('This option is no longer available.');
  const {fields}=contextGroup(option.groupId);
  const part={
   id:uid(),name:data.name,type:data.type,fields,
   quote:{amount:null,currency:S.meta.currency,basis:'total',quantity:1,units:1,
    startDate:fields.startDate,endDate:fields.endDate,conditions:{}},
   quoteHistory:[],bookingId:null,confirmed:false
  };
  editEntity('options',id,{parts:[...(option.parts||[]),part]},'trip','Add option part');
  render();
  openOption(id,part.id);
 });
 return;
}
if(a==='custom-item-field'){simpleForm('Add a field to this item',field('Field label','label','','text','required')+field('Value','value',''),d=>{const o=S.options[id],key='custom'+uid().slice(0,8);if(part){const parts=copy(o.parts),p=parts.find(x=>x.id===part);p.fields[key]=d.value;p.customLabels={...p.customLabels,[key]:d.label};editEntity('options',id,{parts},'trip','Add custom field');}else editEntity('options',id,{fields:{...o.fields,[key]:d.value},customLabels:{...o.customLabels,[key]:d.label}},'trip','Add custom field');openOption(id,part);render();});return;}
if(a==='option-price'){openOption(id,part||null);editor.querySelector('#quote-form')?.scrollIntoView({block:'start'});editor.querySelector('#quote-form [name=amount]')?.focus();return;}
if(a==='option-more'){const o=S.options[id],g=S.groups[o.groupId];showEditor(title(o),`<div class="field-list">${optButton('Edit details & quote','option',`data-id="${id}"`)}${optButton('Schedule on an itinerary day','schedule-option',`data-id="${id}"`)}${optButton('Copy into another alternative','copy-option',`data-id="${id}"`)}${optButton(o.stage==='shortlisted'?'Return to idea':'Shortlist','shortlist',`data-id="${id}"`)}${optButton('Remove from this plan','remove-option',`data-id="${id}"`,'danger')}</div><p class="muted" style="margin-top:20px">Removing also clears this option’s scheduled activity. The option and quote stay in Removed options across this trip.</p>`);wireEditorActions();return;}
if(a==='schedule-option'){openScheduleOption(id);return;}
if(a==='option-link'||a==='activity-link'){
 const activity=a==='activity-link'?S.activities[id]:null;
 const linked=S.options[activity?.optionId];
 const option=activity?(alive(linked)&&linked.scenarioId===activity.scenarioId?linked:null):S.options[id];
 const item=part?option.parts.find(p=>p.id===part):option||activity;
 if(!item)return;
 const fallback=part?directLink(option):directLink({},item.ideaId);
 const shared=U.ideas[item.ideaId];
 simpleForm('Edit direct link',linkField(item.website||fallback)+(option&&fallback?'<p class="muted">Leave blank to use the inherited link.</p>':''),data=>{
  const website=option&&data.website===fallback?'':data.website;
  if(option&&part){
   const parts=copy(S.options[option.id].parts);
   parts.find(p=>p.id===part).website=website;
   editEntity('options',id,{parts},'trip','Edit part link');
  }else if(option)editEntity('options',option.id,{website},'trip','Edit option link');
  else if(shared&&!item.website)editEntity('ideas',shared.id,{website:data.website},'user','Edit activity link');
  else editEntity('activities',id,{website:data.website},'trip','Edit activity link');
  if(activity)openActivity(id);else openOption(id,part);
  render();
 });
 return;
}
if(a==='copy-option'){openCopyOption(id);return;}
if(a==='shortlist'){const o=S.options[id];editEntity('options',id,{stage:o.stage==='shortlisted'?'idea':'shortlisted'},'trip','Change shortlist');editor.close();render();return;}
if(a==='remove-option'){const o=S.options[id],changes=C.removeOptionChanges(S,o);addChanges(changes,'Remove option from plan');editor.pendingSave=null;editor.close();render();toast(C.booking(S,o)?'Removed from plan. The real reservation is still recorded.':'Preserved in Removed options across this trip.');return;}
if(a==='restore-option'){const o=S.options[id];simpleForm('Restore '+title(o),select('Decision group','groupId',o.groupId,vals(S.groups).filter(alive).map(g=>[g.id,S.scenarios[g.scenarioId].name+' · '+(S.stops[g.stopId]?.name||'Transport')+' · '+g.name]),'required'),d=>{const g=S.groups[d.groupId];if(!g)throw Error('Choose a current group.');editEntity('options',id,{groupId:g.id,scenarioId:g.scenarioId,archived:false},'trip','Restore option');editor.close();render();});return;}
if(a==='archive-group'){const g=S.groups[id],changes=[['groups',id,{...g,archived:true,selectedId:null}]];for(const o of C.options(S,id))changes.push(['options',o.id,{...o,archived:true}]);addChanges(changes,'Remove decision group');if(editor.open)editor.close();render();return;}
if(a==='archive-stop'){const st=S.stops[id],gs=C.groups(S,st.scenarioId,id),changes=[['stops',id,{...st,archived:true}]];for(const g of gs){changes.push(['groups',g.id,{...g,archived:true,selectedId:null}]);for(const o of C.options(S,g.id))changes.push(['options',o.id,{...o,archived:true}]);}for(const d of vals(S.days).filter(d=>d.stopId===id)){changes.push(['days',d.id,{...d,archived:true}]);for(const a of vals(S.activities).filter(a=>a.dayId===d.id))changes.push(['activities',a.id,{...a,dayId:null}]);}addChanges(changes,'Remove stop from plan');editor.close();render();return;}
if(a==='archive-day'){const d=S.days[id],changes=[['days',id,{...d,archived:true}]];for(const act of vals(S.activities).filter(a=>alive(a)&&a.scenarioId===d.scenarioId&&a.dayId===id))changes.push(['activities',act.id,{...act,dayId:null,time:'',timeBlock:''}]);addChanges(changes,'Remove day');editor.close();render();toast('Day removed. Ideas and costs kept. Use Undo to restore it.');return;}
if(a==='unschedule-activity'){
 clearTimeout(editorTimer);
 editor.pendingSave?.();
 editor.pendingSave=null;
 editEntity('activities',id,{dayId:null,time:'',timeBlock:''},'trip','Unschedule activity');
 editor.close();render();toast('Removed from schedule. Saved idea and costs kept.');return;
}
if(a==='archive-idea'){editEntity('ideas',id,{archived:true},'user','Archive idea');editor.close();render();return;}
if(a==='archive-task'||a==='archive-expense'||a==='archive-person'){const collection=a==='archive-task'?'tasks':a==='archive-expense'?'expenses':el.dataset.collection;editEntity(collection,id,{archived:true},'trip','Archive item');editor.close();render();return;}
if(a==='archive-scenario'){if(id===S.meta.activeScenario){toast('Choose another active travel plan before archiving this one.');return;}editEntity('scenarios',id,{archived:true},'trip','Archive alternative');if(sid===id)sid=S.meta.activeScenario;editor.close();render();return;}
if(a==='cancel-booking'){editEntity('bookings',id,{canceled:!S.bookings[id].canceled},'trip','Update recorded cancellation');openBooking(id);render();toast('Updated in Furlong only. Contact the provider to change the actual reservation.');return;}
if(a==='rate-lock'){editEntity('meta','trip',{rateLock:S.meta.rateLock?null:{base:S.meta.currency,rates:copy(fx()),asOf:rates.asOf||today()}},'trip','Set planning exchange rates');render();return;}
if(a==='refresh-rates'){await loadRates(true);render();return;}
if(a==='download-offline'){await downloadOffline();return;}
if(a==='export-backup'){await persist();const data={exportedAt:new Date().toISOString(),state:S,user:U,pendingOperations:queue};const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='furlong-trip-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return;}

if(a==='sync-now'){syncError='';await flush();return;}
if(a==='logout'){if(queue.length){await flush();if(queue.length){toast('Sync or export pending changes before signing out.');return;}}const csrf=bundle.csrf;if(db){const tx=db.transaction('documents','readwrite');tx.objectStore('documents').delete('currentUser');tx.objectStore('documents').delete(bundle.userId+':'+tid);}if('caches' in window)for(const name of await caches.keys())if(name.startsWith('furlong-offline-v2-'))await caches.delete(name);const form=document.createElement('form');form.method='POST';form.action='/logout';const input=document.createElement('input');input.type='hidden';input.name='_csrf_token';input.value=csrf;form.append(input);document.body.append(form);form.submit();return;}
}
for(const event of ['wheel','touchstart'])window.addEventListener(event,()=>{routeJumpId='';},{passive:true});
window.addEventListener('pointerdown',event=>{if(event.target===document.documentElement||event.clientX>=document.documentElement.clientWidth)routeJumpId='';},{passive:true});
window.addEventListener('keydown',event=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)&&!event.target.matches('input,textarea,select,[contenteditable=true]'))routeJumpId='';});
window.addEventListener('scroll',()=>{if(!routeFrame)routeFrame=requestAnimationFrame(()=>{routeFrame=0;syncRouteFromScroll();
 if(view==='plan'&&!routeJumpId&&routeStopId){
  const stop=document.getElementById('stop-'+routeStopId);
  if(!stop)return;
  const day=Array.from(stop.querySelectorAll('.itinerary-day')).find(d=>{
   const rect=d.getBoundingClientRect();return rect.top<=innerHeight*.35&&rect.bottom>innerHeight*.35;
  });
  if(window.scrollY===0)rememberPlace(null);
  else if(day||planPreference('place')?.stopId!==routeStopId)rememberPlace(routeStopId,day?.id.slice(4)||null);
 }});},{passive:true});
app.addEventListener('click',event=>{
 const stopNode=event.target.closest('.stop[data-stop-id]');
 if(stopNode)rememberPlace(stopNode.dataset.stopId,event.target.closest('.itinerary-day')?.id.slice(4)||null);
 const summary=event.target.closest('.plan-stop-summary,.day-summary');
 if(summary&&!event.target.closest('button')){
  const city=summary.closest('[data-stop-id]');
  if(city){routeJumpId=city.dataset.stopId;selectRouteStop(routeJumpId,{reveal:true});}
 }
 const el=event.target.closest('[data-action]');if(el){event.preventDefault();dispatch(el).catch(e=>toast(e.message));}});
function describeTaskScope(form){
 if(!form)return;
 const scope=form.elements.scenarioId,submit=form.querySelector('button.primary');
 const update=()=>{
  submit.textContent='Save task · '+scope.selectedOptions[0].textContent;
  const stop=form.elements.stopId;
  if(!stop)return;
  for(const opt of stop.options){
   opt.disabled=Boolean(scope.value&&opt.value&&S.stops[opt.value]?.scenarioId!==scope.value);
  }
  stop.setCustomValidity(stop.selectedOptions[0]?.disabled?'Choose a stop on this route or select None.':'');
 };
 scope.addEventListener('change',update);
 form.elements.stopId?.addEventListener('change',update);
 update();
}
matchMedia('(max-width:850px)').addEventListener('change',()=>{if(view==='compare'&&S)render();});
function wireView(){
 if(view==='reservations')wireReservations();
 const differenceToggle=app.querySelector('#different-only');
 if(differenceToggle)differenceToggle.onchange=()=>{
  compareOnly=differenceToggle.checked;render();
  app.querySelector('#different-only')?.focus({preventScroll:true});
 };
 const jumpDay=app.querySelector('[name="jump-day"]');
 if(jumpDay)jumpDay.onchange=()=>{if(jumpDay.value)jumpToDay(jumpDay.value);};
 describeTaskScope(document.querySelector('#quick-task'));
 for(const img of app.querySelectorAll('.research-cover img'))img.onerror=()=>{const cover=img.parentElement,type=cover.dataset.imageType;img.remove();cover.classList.replace('has-photo','no-photo');cover.insertAdjacentHTML('afterbegin',`<div class="research-placeholder">${categoryIcon(type)}<span>Photo unavailable</span></div>`);};
const form=(id,fn)=>{const el=document.getElementById(id);if(el)el.onsubmit=e=>{e.preventDefault();Promise.resolve(fn(formValues(el))).catch(err=>toast(err.message));};};
form('quick-task',d=>{if(!d.name.trim())throw Error('Enter a task name.');const id=uid();addChanges([['tasks',id,{id,name:d.name.trim(),scenarioId:d.scenarioId===sid?sid:null,stopId:null,optionId:null,status:(prefs().taskStatuses||[])[0]||'To do',dueDate:d.dueDate||null,notes:'',custom:{},archived:false}]],'Add task');render();});
for(const [name,fn] of [['compare-baseline',v=>compareBaseline=v],['compare-phone',v=>comparePhone=v]]){const el=app.querySelector('[name="'+name+'"]');if(el)el.onchange=()=>{fn(el.value);render();};}
form('display-settings',d=>{editEntity('preferences','display',d,'user','Save display preferences');render();});
form('trip-name-form',d=>{editEntity('meta','trip',{name:d.name},'trip','Rename trip');render();});
form('time-blocks-form',d=>{const blocks=d.blocks.split('\n').map(s=>s.trim()).filter(Boolean).map(s=>{const [name,start='']=s.split('|').map(x=>x.trim());if(start&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(start))throw Error('Use time values such as 06:00, or leave them blank.');return {name,start};});editEntity('preferences','display',{timeBlocks:blocks},'user','Customize time blocks');toast('Time blocks saved.');});
form('task-settings',d=>{const statuses=[...new Set(d.statuses.split('\n').map(s=>s.trim()).filter(Boolean))];if(!statuses.includes('Done'))statuses.push('Done');const old=prefs().taskFields||[],taskFields=d.taskFields.split('\n').map(s=>s.trim()).filter(Boolean).map(label=>old.find(f=>f.label===label)||{key:'custom'+uid().slice(0,8),label});editEntity('preferences','display',{tasksEnabled:d.tasksEnabled,taskStatuses:statuses,taskFields},'user','Customize planning tasks');render();});
form('currency-form',async d=>{editEntity('meta','trip',{currency:d.currency,rateLock:null},'trip','Change trip currency');await loadRates();render();});
form('manual-rate',d=>{if(!/^[A-Za-z]{3}$/.test(d.currency)||!(d.rate>0))throw Error('Enter a three-letter currency and a positive rate.');editEntity('meta','trip',{rateLock:{base:S.meta.currency,rates:{...fx(),[d.currency.toUpperCase()]:d.rate},asOf:today()}},'trip','Set manual planning rate');render();});
const search=document.getElementById('idea-search');if(search)search.oninput=()=>{ideaSearch=search.value;clearTimeout(search.timer);search.timer=setTimeout(()=>{const position=search.selectionStart;render();const next=document.getElementById('idea-search');next.focus();next.setSelectionRange(position,position);},180);};
const ideaScopeFilter=document.querySelector('[name="idea-scope"]');if(ideaScopeFilter)ideaScopeFilter.onchange=()=>{ideaScope=ideaScopeFilter.value;ideaCity='';render();};
const cityFilter=document.querySelector('[name="idea-city"]');if(cityFilter)cityFilter.onchange=()=>{ideaCity=cityFilter.value;render();};
const filter=document.querySelector('[name="idea-filter"]');if(filter)filter.onchange=()=>{ideaType=filter.value;render();};
const ideaStatusFilter=document.querySelector('[name="idea-status"]');if(ideaStatusFilter)ideaStatusFilter.onchange=()=>{ideaStatus=ideaStatusFilter.value;render();};
for(const [name,apply] of [
 ['map-city',value=>{resetMapScope();mapCity=value;}],
 ['map-day',value=>{mapDay=value;if(value)mapCity=S.days[value].stopId;}],
 ['map-hotel',value=>{mapHotel=value;mapList=true;}]
]){
 const control=app.querySelector('[name="'+name+'"]');
 if(control)control.onchange=()=>{apply(control.value);mapFocusKey='';mapPinTarget=null;render();};
}
const away=document.getElementById('map-away');
if(away)away.onchange=()=>{mapAway=away.checked;mapFocusKey='';mapPinTarget=null;render();};
for(const [id,key] of [['map-backups','mapBackups'],['map-unscheduled','mapUnscheduled'],['reimbursement-enabled','trackReimbursements']]){const el=document.getElementById(id);if(el)el.onchange=()=>{if(id.startsWith('map-')){mapFocusKey='';mapPinTarget=null;}editEntity('preferences','display',{[key]:el.checked},'user','Change display preference');render();};}
let dragged=null;for(const stop of document.querySelectorAll('[data-stop-id]')){stop.addEventListener('dragstart',e=>{if(e.target.closest('button,input,textarea,select')&&!e.target.closest('.drag-handle')){e.preventDefault();return;}dragged=stop.dataset.stopId;stop.classList.add('dragging');e.dataTransfer.setData('text/plain',dragged);});stop.addEventListener('dragend',()=>stop.classList.remove('dragging'));stop.addEventListener('dragover',e=>{if(dragged)e.preventDefault();});stop.addEventListener('drop',e=>{e.preventDefault();if(dragged&&dragged!==stop.dataset.stopId){const index=C.stops(S,sid).findIndex(s=>s.id===stop.dataset.stopId);moveStop(dragged,index);}dragged=null;});}
}
async function loadRates(refresh=false){if(!navigator.onLine)return;try{const r=await requestAPI(`/api/planner/${tid}/rates?base=${S.meta.currency}${refresh?'&refresh=1':''}`);if(!r.ok)throw Error();rates=await r.json();rates.checkedOn=today();persist();}catch(_){if(!rates.base||rates.base!==S.meta.currency)rates={base:S.meta.currency,rates:{[S.meta.currency]:1},asOf:null};if(refresh)toast('Rates could not refresh. The last available values are retained.');}}
async function downloadOffline(){if(!db){toast('Enable browser storage to download this trip.');return;}if(!('serviceWorker'in navigator)||!('caches'in window)){toast('Offline downloads are unavailable in this browser. Export a trip backup instead.');return;}if(!navigator.onLine){toast('Connect to download or update the offline copy.');return;}try{await flush();if(queue.length)throw Error('Resolve pending edits before updating the offline copy.');const registration=await navigator.serviceWorker.register('/planner-sw.js');await navigator.serviceWorker.ready;const worker=registration.active||registration.waiting||registration.installing,files=[...new Map([...vals(U.ideas).flatMap(i=>i.image?.url?.startsWith('/trip/'+tid+'/planner-files/')?[i.image]:[]),...vals(S.bookings).flatMap(b=>b.attachments||[]),...vals(S.options).flatMap(o=>[...(o.attachments||[]),...(o.parts||[]).flatMap(p=>p.attachments||[])])].map(f=>[f.id,f])).values()];const urls=[location.pathname,'/static/brand/polar-horizon.webp?v=2',...Array.from(document.querySelectorAll('link[rel=stylesheet]'),link=>link.href),...Array.from(document.querySelectorAll('script[src*="/static/planner"],script[src*="/static/brand/appearance"]'),script=>script.src),'/static/furlong-bear.svg','/static/brand/furlong.svg?v=5','/static/brand/brand.css?v=5','/static/brand/review.css?v=1','/static/brand/bear-walking.svg?v=5','/static/brand/bear-walking.png?v=1','/static/brand/bear-head.svg?v=5','/static/brand/bear-head.png?v=1','/static/brand/bear-exploring.svg?v=1','/static/brand/bear-exploring.png?v=1',...files.map(f=>f.url)];await new Promise((resolve,reject)=>{const channel=new MessageChannel();const timeout=setTimeout(()=>reject(Error('Offline download timed out. Try again while connected.')),45000);channel.port1.onmessage=e=>{clearTimeout(timeout);e.data.ok?resolve():reject(Error(e.data.error||'Some files could not download.'));};worker.postMessage({type:'DOWNLOAD',userId:bundle.userId,tripId:tid,urls},[channel.port2]);});offlineReady=new Date().toLocaleString();await persist();toast('Trip and attached reservation files downloaded for offline use.');render();}catch(e){toast(e.message);}}
async function bootstrap(){try{try{db=await openDB();}catch(_){db=null;}
let cached=null,currentUser=db&&await storeGet('currentUser');if(db&&currentUser)cached=await storeGet(currentUser+':'+tid);
let data;try{const response=await fetch(`/api/planner/${tid}`,{headers:{'Accept':'application/json'},cache:'no-store'});if(!response.ok||response.redirected){const error=Error('Sign in to open this trip.');error.accessDenied=true;throw error;}data=await response.json();if(!data.state){const error=Error('Sign in to open this trip.');error.accessDenied=true;throw error;}if(db){await storePut('currentUser',data.userId);cached=await storeGet(data.userId+':'+tid);}queue=cached?.queue||[];undo=cached?.undo||[];rates=cached?.rates||rates;offlineReady=cached?.offlineReady||false;if(offlineReady&&('caches' in window)&&!(await caches.has('furlong-offline-v2-'+data.userId+'-'+tid)))offlineReady=false;integrate(data);}catch(error){if(error.accessDenied||!cached)throw error;bundle=cached;S=cached.state;U=cached.user;queue=cached.queue||[];undo=cached.undo||[];rates=cached.rates||rates;offlineReady=cached.offlineReady||false;syncError=navigator.onLine?'Connection unavailable. Working from the last local copy.':'';}
sid=S.meta.activeScenario||scenarios()[0]?.id;const params=new URLSearchParams(location.search),legacy=params.get('scenario');if(legacy){const match=scenarios().find(s=>String(s.legacyId)===legacy||s.id===legacy);if(match)sid=match.id;}else{try{const last=localStorage.getItem('furlong.lastScenario.'+tid);if(last&&S.scenarios[last]&&!S.scenarios[last].archived)sid=last;}catch(_){}}
view=['plan','ideas','map','compare','travel','tasks','budget','settings'].includes(params.get('view'))?params.get('view'):'plan';render();if(!params.has('view')&&!location.hash)restorePlace();await persist();flush();loadRates().then(()=>{if(!editor.open)render();});
window.addEventListener('online',async()=>{syncError='';try{const r=await fetch(`/api/planner/${tid}`,{cache:'no-store'});if(r.ok&&!r.redirected){const fresh=await r.json();if(fresh.userId!==bundle.userId){toast('A different account is signed in. Reload to continue.');return;}integrate(fresh);persist();}}catch(_){}flush();loadRates();render();});window.addEventListener('offline',()=>{persist();render();});window.addEventListener('beforeunload',e=>{if(queue.length&&syncError){e.preventDefault();e.returnValue='';}});setInterval(()=>{if(rates.checkedOn!==today())loadRates();},60000);
}catch(error){app.innerHTML=`<div class="boot"><span class="wordmark">furlong.</span><h2 style="margin-top:20px">Unable to open this trip</h2><p>${text(error.message||'The workspace could not open.')}</p><p><a class="button primary" href="/login">Sign in</a> <a class="button" href="/">My Trips</a></p></div>`;}}
// Keep removed planning records discoverable from the idea collection.
const regularIdeas=ideasHTML;ideasHTML=function(){return showUnused?unusedHTML():regularIdeas().replace('<div class="toolbar">','<div class="toolbar">'+optButton('Removed options across this trip','unused-toggle'));};
await bootstrap();
})();
