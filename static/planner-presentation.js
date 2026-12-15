/* Read-only view models. Do not change trip records when formatting a view. */
(function(root,factory){const C=typeof module==='object'&&module.exports?require('./planner-core.js'):root.FurlongCore;const api=factory(C);if(typeof module==='object'&&module.exports)module.exports=api;else root.FurlongPresentation=api;})(typeof globalThis!=='undefined'?globalThis:this,function(C){
'use strict';
const values=o=>Object.values(o||{}),live=x=>x&&!x.archived;
const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T12:00:00Z'))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
function itineraryDates(s,sid,stops){
 const dates=[s.scenarios[sid]?.startDate],stopIds=new Set(stops.map(st=>st.id));
 for(const st of routeStops(s,sid)) dates.push(st.start,st.end);
 for(const day of values(s.days)){
  if(live(day)&&day.scenarioId===sid&&stopIds.has(day.stopId)) dates.push(itineraryDayDate(s,day));
 }
 return dates.filter(validDate).sort();
}
function optionDateReview(scheduledDates){
 // Allow room for flights and stays immediately before or after the itinerary.
 const paddingDays=30,earliest=C.dayNumber(scheduledDates[0])-paddingDays;
 const latest=C.dayNumber(scheduledDates.at(-1))+paddingDays;
 return item=>{
  const fields=item.fields||{},issues={};
  for(const [key,label] of [['startDate','Start date'],['endDate','End date']]){
   const value=fields[key];
   if(value==null||value==='') continue;
   if(!validDate(value)) issues[key]=`${label} (${value}) is invalid.`;
   else if(scheduledDates.length&&(C.dayNumber(value)<earliest||C.dayNumber(value)>latest)){
    issues[key]=`${label} (${value}) is more than ${paddingDays} days outside this itinerary. Check the date and year.`;
   }
  }
  const start=C.dayNumber(fields.startDate),end=C.dayNumber(fields.endDate);
  // A flight can arrive on the previous local calendar day across the date line.
  const difference=item.type==='flight'?1:0;
  if(!Object.keys(issues).length&&start!==null&&end!==null&&end<start-difference){
   return {dates:[],warnings:[`End date (${fields.endDate}) comes before start date (${fields.startDate}).`]};
  }
  return {dates:['startDate','endDate'].filter(key=>!issues[key]).map(key=>fields[key]).filter(validDate),warnings:Object.values(issues)};
 };
}
function itineraryDateReview(s,sid){
 const stops=C.stops(s,sid),dates=itineraryDates(s,sid,stops),warnings=[];
 const review=optionDateReview(dates);
 for(const group of C.groups(s,sid)){
  const option=s.options[group.selectedId];
  if(!live(option)||option.scenarioId!==sid||option.groupId!==group.id) continue;
  const result=review(option);
  dates.push(...result.dates);
  if(result.warnings.length) warnings.push({group,option,messages:result.warnings});
  for(const part of (option.parts||[]).filter(live)){
   const {warnings:messages}=review(part);
   if(messages.length) warnings.push({group,option,part,messages});
  }
 }
 return {dates,warnings,stops};
}
function tripContext(s,sid){
 const {dates,stops}=itineraryDateReview(s,sid);
 dates.sort();return {start:dates[0]||null,end:dates[dates.length-1]||null,travelers:values(s.travelers).filter(live).length,stops:stops.length,alternative:s.scenarios[sid]?.name||''};
}
function comparisonFacts(o){
 const parts=o.parts||[],first=parts[0]?.fields||o.fields||{},last=parts[parts.length-1]?.fields||first,f=o.fields||{};
 const duration=parts.length?parts.map(p=>C.duration(p)): [C.duration(o)];
 const hours=duration.every(n=>n!==null&&Number.isFinite(n))?duration.reduce((a,b)=>a+b,0):null;
 const durationLabel=hours===null?'Not recorded':`${Math.floor(Math.round(hours*60)/60)}h ${Math.round(hours*60)%60}m${parts.length?' in transit':''}`;
 if(['flight','transport'].includes(o.type))return [
  {label:'Departure',value:[first.departureTime,first.origin].filter(Boolean).join(' · ')||'Not recorded'},
  {label:'Arrival',value:[last.arrivalTime,last.destination].filter(Boolean).join(' · ')||'Not recorded'},
  {label:'Duration',value:durationLabel},
  {label:o.type==='flight'?'Connections':'Mode',value:String((o.type==='flight'?(f.layovers===0?'Nonstop':f.layovers):f.mode)||(parts.length?`${parts.length} legs`:'Not recorded'))}
 ];
 if(['hotel','castle','accommodation'].includes(o.type)){
  const nights=validDate(f.startDate)&&validDate(f.endDate)?C.dayNumber(f.endDate)-C.dayNumber(f.startDate):null;
  return [{label:'Nights',value:nights!==null&&nights>=0?String(nights):'Not set'},
   {label:'Rooms',value:f.rooms==null||f.rooms===''?'Not set':String(f.rooms)},
   {label:'Guests',value:f.guests==null||f.guests===''?'Not set':String(f.guests)},
   {label:'Cancellation',value:f.cancellation||'Not recorded'}];
 }
 return [{label:'Time',value:f.startTime||f.timeBlock||'Anytime'},
  {label:'Duration',value:durationLabel},
  {label:'Travelers',value:f.travelers??f.guests??'Not set'},
  {label:'Reservation',value:f.reservation||'Not recorded'}];
}
function optionStatuses(s,o,g,fx){
 const state=C.status(s,o,g),cost=C.cost(s,o,fx);
 const badges=[state==='Idea'||state==='Shortlisted'?'Saved':state];
 if(g?.selectedId===o.id&&!badges.includes('Selected'))badges.push('Selected');
 if(cost.paid>0)badges.push(!cost.unknown&&cost.paid>=cost.amount-.005?'Paid':'Part paid');
 return badges;
}
function ideaOptions(s,sid,ideaId){return values(s.options).filter(o=>live(o)&&o.scenarioId===sid&&o.ideaId===ideaId&&live(s.groups[o.groupId])&&s.groups[o.groupId].scenarioId===sid);}
function coordinates(record){
 if(record?.lat==null||record?.lng==null||record.lat===''||record.lng==='')return null;
 const lat=Number(record.lat),lng=Number(record.lng);
 return Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180?[lat,lng]:null;
}
function mapPoints(s,u,sid,{day='',backups=false,unscheduled=false}={}){
 const stops=C.stops(s,sid),stopIds=new Set(stops.map(st=>st.id)),focus=day&&s.days[day];
 if(day&&(!live(focus)||focus.scenarioId!==sid||!stopIds.has(focus.stopId)))return [];
 const points=[],linked=new Set(),scheduled=new Set();
 const push=(kind,record,name,location,stopId,extra={})=>points.push({key:kind+':'+record.id,kind,id:record.id,name,coordinates:coordinates(location),address:location?.location||'',ideaId:kind==='idea'?record.id:record.ideaId,stopId,...extra});
 for(const st of stops)if(!focus||focus.stopId===st.id)push('stop',st,st.name,st,st.id);
 const activities=values(s.activities).filter(a=>live(a)&&a.scenarioId===sid&&live(s.days[a.dayId])&&s.days[a.dayId].scenarioId===sid&&stopIds.has(s.days[a.dayId].stopId));
 for(const a of activities){linked.add(a.ideaId);if(a.optionId)scheduled.add(a.optionId);}
 for(const g of C.groups(s,sid))for(const o of C.options(s,g.id)){
  if(o.scenarioId!==sid)continue;linked.add(o.ideaId);
  if(scheduled.has(o.id)||(!backups&&g.selectedId!==o.id)||(g.stopId&&!stopIds.has(g.stopId))||(focus&&g.stopId!==focus.stopId))continue;
  const idea=u.ideas[o.ideaId];push('option',o,C.title(o,u),idea,g.stopId,{status:C.status(s,o,g)});
 }
 for(const a of activities)if(!focus||a.dayId===focus.id)push('activity',a,a.name||u.ideas[a.ideaId]?.name||'Activity',u.ideas[a.ideaId],s.days[a.dayId].stopId,{time:a.time||a.timeBlock||'Anytime'});
 if(unscheduled&&!day)for(const idea of values(u.ideas).filter(i=>live(i)&&i.originTripId===s.meta.tripId&&!linked.has(i.id)))push('idea',idea,idea.name,idea,null,{status:'Unscheduled'});
 return points;
}
function milesBetween(a,b){
 if(!a||!b)return null;
 const rad=Math.PI/180;
 const h=Math.sin((a[0]-b[0])*rad/2)**2+
  Math.cos(a[0]*rad)*Math.cos(b[0]*rad)*Math.sin((a[1]-b[1])*rad/2)**2;
 return 3958.76*2*Math.asin(Math.sqrt(Math.min(1,h)));
}
function mapOverview(s,u,sid,{city='',day='',hotel='',backups=false,unscheduled=false,away=false,citiesOnly=false}={}){
 if(citiesOnly&&!city&&!day){
  const visible=C.stops(s,sid).map(st=>({kind:'stop',category:'city',key:'stop:'+st.id,id:st.id,stopId:st.id,
   name:st.name,address:st.location||'',coordinates:coordinates(st)}));
  return {visible,list:visible,hotels:[],farCount:0,citiesOnly:true};
 }
 const stopId=day?s.days[day]?.stopId:city;
 const points=mapPoints(s,u,sid,{day,backups:true,unscheduled}).filter(p=>!stopId||p.stopId===stopId).map(p=>{
  const o=p.kind==='option'?s.options[p.id]:null;
  const type=o?.type||u.ideas[p.ideaId]?.type;
  const category=p.kind==='stop'?'city':['castle','hotel','accommodation'].includes(type)?'stay':
   ['flight','transport','train','car','transfer'].includes(type)?'travel':'sight';
  return {...p,category,alternative:!!o&&s.groups[o.groupId]?.selectedId!==o.id};
 });
 const hotels=stopId?points.filter(p=>p.category==='stay'&&p.kind==='option'):[];
 const base=hotels.find(p=>p.key===hotel)||hotels.find(p=>!p.alternative&&p.coordinates)||hotels.find(p=>!p.alternative);
 const center=stopId&&(points.find(p=>p.kind==='stop')?.coordinates||base?.coordinates);
 const list=points.filter(p=>backups||!p.alternative||p===base);
 for(const p of list){
  p.miles=milesBetween(base?.coordinates,p.coordinates);
  p.far=!!center&&p!==base&&p.category!=='city'&&milesBetween(center,p.coordinates)>15;
 }
 const visible=list.filter(p=>away||!p.far);
 return {base,hotels,list,visible,stopId,farCount:list.filter(p=>p.far).length};
}
function itineraryDayDate(s,day){return day.date||(validDate(s.stops[day.stopId]?.startDate)?C.datePlus(s.stops[day.stopId].startDate,Number(day.position||0)):null);}
function stopItinerary(s,sid,stopId){
 const stop=s.stops[stopId];if(!live(stop)||stop.scenarioId!==sid)return {days:[],stays:[],unscheduled:[]};
 const days=values(s.days).filter(d=>live(d)&&d.scenarioId===sid&&d.stopId===stopId)
  .sort((a,b)=>(itineraryDayDate(s,a)||'9999').localeCompare(itineraryDayDate(s,b)||'9999')||C.byPosition(a,b))
  .map(day=>({day,activities:values(s.activities).filter(a=>live(a)&&a.scenarioId===sid&&a.dayId===day.id).map(activity=>({activity,option:null})),groups:[]}));
 const byId=new Map(days.map(entry=>[entry.day.id,entry])),byDate=new Map();
 for(const entry of days){const date=itineraryDayDate(s,entry.day);if(date&&!byDate.has(date))byDate.set(date,entry);}
 const stays=[],unscheduled=[];
 const add=(target,group,option)=>{let entry=target.find(entry=>entry.group.id===group.id);if(!entry){entry={group,options:[]};target.push(entry);}entry.options.push(option);};
 for(const group of C.groups(s,sid,stopId)){
  const options=C.options(s,group.id).filter(o=>o.scenarioId===sid);
  if(!options.length){(['hotel','castle','flight','transport'].includes(group.type)?stays:unscheduled).push({group,options:[]});continue;}
  for(const option of options){
   if(['hotel','castle','accommodation','flight','transport'].includes(option.type)){add(stays,group,option);continue;}
   const activity=C.scheduledActivity(s,option);
   // An explicit assignment (including unscheduling) takes precedence over an old quote date.
   const target=activity?byId.get(activity.dayId):byDate.get(option.fields?.startDate);
   if(!target){add(unscheduled,group,option);continue;}
   const row=activity&&target.activities.find(row=>row.activity.id===activity.id);
   if(row&&(!row.activity.optionId||row.activity.optionId===option.id)&&!row.option)row.option=option;
   else add(target.groups,group,option);
  }
 }
 return {days,stays,unscheduled};
}
function routeStops(s,sid){return C.stops(s,sid).map(st=>({id:st.id,name:st.name||st.location||'Unnamed stop',location:st.location||st.name||'',start:validDate(st.startDate)?st.startDate:null,end:validDate(st.startDate)&&st.nights!=null&&st.nights!==''&&Number.isFinite(Number(st.nights))&&Number(st.nights)>=0?C.datePlus(st.startDate,Number(st.nights)):null}));}
function travelDurations(s,sid){
 const byDay=new Map();let total=0,unknown=0;
 for(const g of C.groups(s,sid)){
  const o=s.options[g.selectedId];if(!live(o)||!['flight','transport'].includes(o.type))continue;
  const segments=o.parts?.length?o.parts.filter(live):[o];
  const first=segments[0]?.fields||{},last=segments.at(-1)?.fields||{};
  const start=C.zonedStamp(first.startDate,first.departureTime,first.originZone),end=C.zonedStamp(last.endDate||last.startDate,last.arrivalTime,last.destinationZone);
  const times=segments.map(C.duration),elapsed=start!==null&&end!==null&&end>=start?(end-start)/3600000:null;
  if(elapsed===null&&(!times.length||times.some(n=>!Number.isFinite(n))))unknown++;
  const hours=elapsed??times.reduce((sum,n)=>sum+(Number.isFinite(n)?n:0),0);
  const date=first.startDate||o.fields?.startDate||g.startDate;
  total+=hours;if(validDate(date))byDay.set(date,(byDay.get(date)||0)+hours);else if(hours)unknown++;
 }
 const longest=[...byDay.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).find(([,hours])=>hours>0);
 return {total,unknown,longest:longest?{date:longest[0],hours:longest[1]}:null};
}
function stopChanges(base,other){
 const collect=stops=>{const m=new Map();for(const stop of stops){const name=String(stop.name||stop.location||'Unnamed stop').trim(),key=name.toLocaleLowerCase();const old=m.get(key);m.set(key,{name,nights:(old?.nights||0)+Number(stop.nights||0)});}return m;};
 const a=collect(base),b=collect(other),changes=[];
 for(const [key,stop] of b){if(!a.has(key))changes.push('Adds '+stop.name);else if(stop.nights!==a.get(key).nights){const d=stop.nights-a.get(key).nights;changes.push(stop.name+' · '+Math.abs(d)+(Math.abs(d)===1?' night':' nights')+(d>0?' more':' fewer'));}}
 for(const [key,stop] of a)if(!b.has(key))changes.push('Skips '+stop.name);
 const common=(stops,other)=>stops.map(st=>String(st.name||st.location||'Unnamed stop').trim().toLocaleLowerCase()).filter(k=>other.has(k)).join('|');
 if(common(base,b)!==common(other,a))changes.push('Changes stop order');
 return changes;
}
function budgetCategories(s,sid,fx,record){
 const types={hotel:'Accommodation',castle:'Accommodation',accommodation:'Accommodation',flight:'Flights',transport:'Ground transport',activity:'Activities',experience:'Activities',restaurant:'Food',dining:'Food',food:'Food',other:'Other'};
 const sums=new Map(),seen=new Set();
 const add=(name,amount=0,unknown=false,source,provisional=false)=>{const label=types[String(name||'other').toLowerCase()]||String(name||'Other').replace(/^./,c=>c.toUpperCase());const row=sums.get(label)||{label,amount:0,unknown:0};row.amount+=Number(amount);row.unknown+=Number(unknown);sums.set(label,row);record?.(label,{amount,unknown,provisional},source);};
 for(const g of C.groups(s,sid)){const o=s.options[g.selectedId];if(live(o)){const v=C.cost(s,o,fx,seen);add(o.type||g.type,v.amount,v.unknown,o,v.provisional);}else if(g.allowance!=null)add(g.type,g.allowance,false,g.name+' allowance');}
 add('food',s.scenarios[sid]?.foodAllowance||0,false,'Food allowance');
 for(const e of values(s.expenses).filter(e=>live(e)&&e.scenarioId===sid&&!e.coveredByAllowance)){const v=C.cost(s,{id:e.id,expenseId:e.id,quote:{amount:e.amount,currency:e.currency||s.meta.currency,basis:'total'}},fx);add(e.category,v.amount,v.unknown,e);}
 return [...sums.values()].sort((a,b)=>a.label.localeCompare(b.label));
}
function lodgingForNight(s,option,date){
 if(!['hotel','accommodation','castle'].includes(option?.type)||!validDate(date))return null;
 const booking=C.booking(s,option),start=booking?.fields?.startDate||option.fields?.startDate,end=booking?.fields?.endDate||option.fields?.endDate;
 if(!validDate(start)||!validDate(end)||date<start||date>=end)return null;
 return {start,end,night:C.dayNumber(date)-C.dayNumber(start)+1,nights:C.dayNumber(end)-C.dayNumber(start)};
}
// Compare only displayed values. Copies have different database IDs.
// Subtract the shared occurrences, preserving duplicates in each remaining list.
function differingItems(lists){
 if(lists.length<2)return lists;
 const counts=lists.map(list=>{
  const map=new Map();
  for(const item of list)map.set(item,(map.get(item)||0)+1);
  return map;
 });
 return lists.map(list=>{
  const seen=new Map();
  return list.filter(item=>{
   const n=(seen.get(item)||0)+1;seen.set(item,n);
   return counts.some(map=>(map.get(item)||0)<n);
  });
 });
}
function comparisonPlan(s,user,sid,fx,sortActivities){
 const stops=C.stops(s,sid),groups=C.groups(s,sid),budget=C.budget(s,sid,fx);
 const days=stops.flatMap(st=>values(s.days).filter(d=>live(d)&&d.scenarioId===sid&&d.stopId===st.id))
  .sort((a,b)=>(itineraryDayDate(s,a)||'9999').localeCompare(itineraryDayDate(s,b)||'9999')||C.byPosition(a,b));
 const items=new Map(),missing=[],recheck=[],decisions=[],stays=[],journeys=[];
 const categories=budgetCategories(s,sid,fx,(label,cost,source)=>{
  const group=s.groups[source.groupId];
  const name=typeof source==='string'?source:group?C.title(source,user):source.name||label;
  const context=group&&(s.stops[group.stopId]?.name||group.name);
  if(!items.has(label))items.set(label,[]);
  const description=context&&context!==name?context+' · '+name:name;
  items.get(label).push({name:description,...cost});
  if(cost.unknown)missing.push(description);
  if(cost.provisional)recheck.push(description);
 });
 const schedule=days.map(d=>{
  const date=itineraryDayDate(s,d),city=s.stops[d.stopId].name;
  const activities=values(s.activities).filter(a=>live(a)&&a.scenarioId===sid&&a.dayId===d.id)
   .sort(sortActivities||C.byPosition).map(a=>{
    const name=a.name||user.ideas[a.ideaId]?.name||'Activity';
    if(!live(s.options[a.optionId]))missing.push(name);
    return [a.time||(a.timeBlock==='Anytime'?'':a.timeBlock),name].filter(Boolean).join(' · ');
   });
  return {date,city,title:d.title||'',activities,connections:[],overnight:[]};
 });
 let pendingTravel=false;
 for(const group of groups){
  const o=s.options[group.selectedId],city=s.stops[group.stopId]?.name;
  if(!live(o)){
   decisions.push([city,group.name||group.type||'Option',group.allowance!=null?'Using allowance':''].filter(Boolean).join(' · '));
   if(['flight','transport'].includes(group.type))pendingTravel=true;
   continue;
  }
  const f=C.booking(s,o)?.fields||o.fields||{},name=C.title(o,user);
  if(['hotel','castle','accommodation'].includes(o.type)){
   for(const day of schedule){
    if(lodgingForNight(s,o,day.date))day.overnight.push('Stay · '+name);
   }
   stays.push([city,name,[f.startDate,f.endDate].filter(Boolean).join(' – ')].filter(Boolean).join(' · '));
  }
  if(['transport','flight'].includes(o.type)){
   const legs=(o.parts?.length?o.parts:[o]).filter(live).map(part=>{
    const fields=C.booking(s,part)?.fields||part.fields||{};
    return [fields.mode,[fields.origin,fields.destination].filter(Boolean).join(' → '),fields.startDate,fields.departureTime,fields.arrivalTime].filter(Boolean).join(' · ');
   });
   const departure=o.parts?.[0]?.fields?.startDate||f.startDate||group.startDate;
   const day=schedule.find(d=>d.date&&d.date===departure);
   if(day)day.connections.push('Travel · '+[...new Set([group.name,name].filter(Boolean))].join(' · '));
   journeys.push([...new Set([group.name,name,...legs])].filter(Boolean).join(' · '));
  }
 }
 const warnings=C.notices(s,user,sid,fx).filter(n=>!['decision','quote'].includes(n.kind))
  .map(n=>[n.name,n.detail].join(' · '));
 for(const w of itineraryDateReview(s,sid).warnings)warnings.push([C.title(w.option,user),...w.messages].join(' · '));
 const travel=travelDurations(s,sid);
 const nights=stops.length&&stops.every(st=>st.nights!=null&&st.nights!=='')?stops.reduce((sum,st)=>sum+Number(st.nights),0):null;
 return {scenario:s.scenarios[sid],stops,schedule,nights,budget,categories,items,travel,journeys,stays,missing,recheck,decisions,warnings,
  travelComplete:!pendingTravel&&!travel.unknown&&travel.total>0,
  priceComplete:!missing.length&&!recheck.length&&!decisions.length&&!!stops.length};
}
return {comparisonPlan,differingItems,travelDurations,stopChanges,budgetCategories,lodgingForNight,routeStops,stopItinerary,itineraryDayDate,validDate,tripContext,itineraryDateReview,comparisonFacts,optionStatuses,ideaOptions,coordinates,mapPoints,mapOverview,milesBetween};
});
