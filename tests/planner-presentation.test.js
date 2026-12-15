const test=require('node:test'),assert=require('node:assert/strict'),P=require('../static/planner-presentation.js');
const fixture=()=>({meta:{currency:'USD',tripId:12},scenarios:{s:{id:'s',name:'Main route',budget:1000,startDate:'2027-09-01'},other:{id:'other',name:'Alternative'}},stops:{a:{id:'a',scenarioId:'s',name:'Edinburgh',startDate:'2027-09-01',nights:3,lat:55.95,lng:-3.18},b:{id:'b',scenarioId:'other',name:'London',startDate:'2028-02-01',nights:8,lat:51.5,lng:-.1}},groups:{g:{id:'g',scenarioId:'s',stopId:'a',selectedId:'o'},x:{id:'x',scenarioId:'other',stopId:'b',selectedId:'x'}},options:{o:{id:'o',scenarioId:'s',groupId:'g',ideaId:'i',type:'hotel',fields:{startDate:'2027-09-01',endDate:'2027-09-04'},quote:{amount:100,currency:'USD',basis:'total'}},x:{id:'x',scenarioId:'other',groupId:'x',ideaId:'i',fields:{startDate:'2028-02-01'}}},days:{d:{id:'d',scenarioId:'s',stopId:'a',date:'2027-09-02'}},activities:{},travelers:{t:{id:'t',name:'Traveler'},removed:{id:'removed',archived:true}},payments:{},bookings:{}});
const user=()=>({ideas:{i:{id:'i',name:'Hotel',originTripId:12,lat:55.96,lng:-3.19},local:{id:'local',name:'Museum',originTripId:12,lat:55.9,lng:-3.1},foreign:{id:'foreign',name:'Private other trip',originTripId:99,lat:51,lng:0}}});
test('trip header uses the selected alternative, checkout dates and real traveler count without modifying records',()=>{
 const s=fixture(),before=structuredClone(s);
 assert.deepEqual(P.tripContext(s,'s'),{start:'2027-09-01',end:'2027-09-04',travelers:1,stops:1,alternative:'Main route'});
 assert.equal(P.tripContext(s,'other').end,'2028-02-09');assert.deepEqual(s,before);
});
test('an outlying selected train date prompts a review without stretching the summary',()=>{
 const s=fixture();
 s.options.o.type='transport';
 s.options.o.fields={startDate:'2027-09-02',endDate:'0007-09-02'};
 const before=structuredClone(s);
 const [warning]=P.itineraryDateReview(s,'s').warnings;
 assert.equal(warning.option.id,'o');
 assert.match(warning.messages[0],/End date \(0007-09-02\)/);
 assert.equal(P.tripContext(s,'s').start,'2027-09-01');
 assert.equal(P.tripContext(s,'s').end,'2027-09-04');
 assert.equal(P.itineraryDayDate(s,s.days.d),'2027-09-02');
 assert.equal(P.itineraryDateReview(s,'other').warnings.length,0);
 assert.deepEqual(s,before);
 s.options.o.fields.endDate='2027-09-02';
 assert.equal(P.itineraryDateReview(s,'s').warnings.length,0);
});
test('itinerary date review allows nearby travel and identifies the affected part',()=>{
 const s=fixture();
 s.options.o.type='flight';
 s.options.o.fields={startDate:'2027-08-31',endDate:'2027-09-01'};
 s.options.o.parts=[
  {id:'flight',type:'flight',fields:{startDate:'2027-09-01',endDate:'2027-08-31'}},
  {id:'train',type:'transport',fields:{startDate:'2027-09-03',endDate:'2027-09-02'}},
  {id:'taxi',type:'transport',fields:{startDate:'2027-09-03'}}
 ];
 assert.equal(P.tripContext(s,'s').start,'2027-08-31');
 const warnings=P.itineraryDateReview(s,'s').warnings;
 assert.deepEqual(warnings.map(warning=>warning.part?.id),['train']);
 assert.match(warnings[0].messages[0],/comes before start date/);
});
test('comparison facts preserve unknowns and do not infer zero-price, nonstop, rooms or travel times',()=>{
 const unknown=P.comparisonFacts({type:'flight',fields:{origin:'DUB',destination:'EDI'}});
 assert.equal(unknown.find(x=>x.label==='Duration').value,'Not recorded');assert.equal(unknown.find(x=>x.label==='Connections').value,'Not recorded');
 const hotel=P.comparisonFacts({type:'hotel',fields:{startDate:'2027-09-01',endDate:'2027-09-04'}});
 assert.equal(hotel[0].value,'3');assert.equal(hotel[1].value,'Not set');
 const overnight=P.comparisonFacts({type:'flight',fields:{startDate:'2027-09-01',endDate:'2027-09-02',departureTime:'23:00',arrivalTime:'02:00',originZone:'Europe/London',destinationZone:'Europe/London',layovers:0}});
 assert.equal(overnight.find(x=>x.label==='Duration').value,'3h 0m');assert.equal(overnight.find(x=>x.label==='Connections').value,'Nonstop');
 const parts=P.comparisonFacts({type:'flight',parts:[{fields:{duration:2}},{fields:{}}]});
 assert.equal(parts.find(x=>x.label==='Duration').value,'Not recorded');
});
test('payment badges distinguish selected, booked, part paid and paid, including refunds',()=>{
 const s=fixture(),o=s.options.o,g=s.groups.g;
 assert.deepEqual(P.optionStatuses(s,o,g,{}),['Selected']);
 o.bookingId='b';s.bookings.b={id:'b',quote:o.quote};
 s.payments.p={id:'p',bookingId:'b',amount:25,currency:'USD',baseAmount:25,baseCurrency:'USD'};
 assert.deepEqual(P.optionStatuses(s,o,g,{}),['Booked','Selected','Part paid']);
 s.payments.p.amount=100;s.payments.p.baseAmount=100;assert.ok(P.optionStatuses(s,o,g,{}).includes('Paid'));
 s.payments.refund={id:'refund',bookingId:'b',amount:10,currency:'USD',baseAmount:10,baseCurrency:'USD',refund:true};
 assert.ok(P.optionStatuses(s,o,g,{}).includes('Part paid'));assert.ok(!P.optionStatuses(s,o,g,{}).includes('Paid'));
});
test('saved idea pricing and map points stay scoped to the current alternative and trip',()=>{
 const s=fixture(),u=user(),before=JSON.stringify([s,u]);
 assert.deepEqual(P.ideaOptions(s,'s','i').map(o=>o.id),['o']);
 const points=P.mapPoints(s,u,'s',{unscheduled:true});
 assert.deepEqual(points.map(p=>p.key),['stop:a','option:o','idea:local']);
 assert.ok(!points.some(p=>p.name==='Private other trip'));assert.equal(JSON.stringify([s,u]),before);
 assert.deepEqual(P.mapPoints(s,u,'s',{day:'missing'}),[]);
 s.days.other={id:'other',scenarioId:'other',stopId:'b'};assert.deepEqual(P.mapPoints(s,u,'s',{day:'other'}),[]);
});
test('scheduled activities have one pin and day filters exclude other dates and archived records',()=>{
 const s=fixture(),u=user();s.activities.act={id:'act',scenarioId:'s',dayId:'d',optionId:'o',ideaId:'i',name:'Hotel check-in',time:'15:00'};
 assert.deepEqual(P.mapPoints(s,u,'s',{day:'d'}).map(p=>p.key),['stop:a','activity:act']);
 s.activities.act.archived=true;assert.deepEqual(P.mapPoints(s,u,'s',{day:'d'}).map(p=>p.key),['stop:a','option:o']);
 s.stops.a.archived=true;assert.deepEqual(P.mapPoints(s,u,'s',{day:'d'}),[]);
});
test('coordinates accept the equator and prime meridian while rejecting missing or invalid locations',()=>{
 assert.deepEqual(P.coordinates({lat:0,lng:0}),[0,0]);
 for(const record of [{lat:'',lng:0},{lat:null,lng:0},{lat:91,lng:10},{lat:0,lng:181},{lat:'invalid',lng:0}])assert.equal(P.coordinates(record),null);
});
test('city itinerary places activities under their assigned days and keeps accommodation separate without duplicating options',()=>{
 const s=fixture();s.options.o.type='activity';s.options.o.fields.startDate='2027-09-02';
 s.activities.act={id:'act',scenarioId:'s',dayId:'d',optionId:'o',ideaId:'i',name:'Museum'};
 s.groups.hotel={id:'hotel',scenarioId:'s',stopId:'a',type:'hotel'};
 s.options.hotel={id:'hotel',groupId:'hotel',scenarioId:'s',type:'hotel',fields:{startDate:'2027-09-02'}};
 s.options.dated={id:'dated',groupId:'g',scenarioId:'s',type:'restaurant',fields:{startDate:'2027-09-02'}};
 s.options.open={id:'open',groupId:'g',scenarioId:'s',type:'activity',fields:{}};
 const before=structuredClone(s),layout=P.stopItinerary(s,'s','a');
 assert.equal(layout.days[0].activities[0].option.id,'o');assert.deepEqual(layout.days[0].groups[0].options.map(o=>o.id),['dated']);
 assert.deepEqual(layout.stays[0].options.map(o=>o.id),['hotel']);assert.deepEqual(layout.unscheduled[0].options.map(o=>o.id),['open']);
 assert.deepEqual(s,before);
});
test('explicit unscheduling and another city or scenario take precedence over stale activity dates',()=>{
 const s=fixture();s.options.o.type='activity';s.options.o.fields.startDate='2027-09-02';
 s.activities.act={id:'act',scenarioId:'s',dayId:null,optionId:'o',ideaId:'i'};
 let layout=P.stopItinerary(s,'s','a');assert.equal(layout.days[0].groups.length,0);assert.equal(layout.unscheduled[0].options[0].id,'o');
 s.activities.act.dayId='elsewhere';s.days.elsewhere={id:'elsewhere',scenarioId:'s',stopId:'new',date:'2027-09-02'};
 layout=P.stopItinerary(s,'s','a');assert.equal(layout.unscheduled[0].options[0].id,'o');
 assert.deepEqual(P.stopItinerary(s,'s','b'),{days:[],stays:[],unscheduled:[]});
});
test('route strip follows the active alternative and real stop order without changing dates or records',()=>{
 const s=fixture();s.stops.c={id:'c',name:'Galway',location:'Galway',scenarioId:'s',position:2,startDate:'2027-09-04',nights:3};
 s.stops.hidden={id:'hidden',scenarioId:'s',position:1,archived:true,startDate:'2027-08-01',nights:9};
 const before=structuredClone(s),stops=P.routeStops(s,'s');
 assert.deepEqual(stops.map(st=>st.id),['a','c']);assert.equal(stops[1].end,'2027-09-07');
 assert.deepEqual(P.routeStops(s,'other').map(st=>st.id),['b']);assert.deepEqual(P.routeStops(s,'empty'),[]);assert.deepEqual(s,before);
});
test('route strip leaves unknown dates and nights unknown rather than inventing a checkout',()=>{
 const s=fixture();s.stops.a.nights=null;assert.equal(P.routeStops(s,'s')[0].end,null);
 s.stops.a.nights='';assert.equal(P.routeStops(s,'s')[0].end,null);
 s.stops.a.startDate='';assert.equal(P.routeStops(s,'s')[0].start,null);
 s.stops.a.startDate='2027-02-31';assert.equal(P.routeStops(s,'s')[0].start,null);
});
test('city map compares stays without changing the trip or pulling in other scenarios',()=>{
 const s=fixture(),u=user();
 s.options.alt={...s.options.o,id:'alt',ideaId:'local'};
 s.activities.far={id:'far',scenarioId:'s',dayId:'d',ideaId:'far'};
 u.ideas.far={id:'far',name:'Tour',lat:56.8,lng:-5};
 const before=structuredClone([s,u]);
 const city=P.mapOverview(s,u,'s',{city:'a'});
 assert.equal(city.base.key,'option:o');
 assert.equal(city.hotels.length,2);
 assert.equal(city.farCount,1);
 assert.deepEqual(city.visible.map(p=>p.key),['stop:a','option:o']);
 const alt=P.mapOverview(s,u,'s',{day:'d',hotel:'option:alt',away:true});
 assert.equal(alt.base.name,'Museum');
 assert.ok(alt.visible.find(p=>p.id==='far').miles>50);
 assert.ok(alt.visible.every(p=>p.stopId==='a'));
 assert.deepEqual([s,u],before);
 assert.equal(P.mapOverview(s,u,'other',{city:'a'}).visible.length,0);
 assert.equal(P.mapOverview(s,u,'s').farCount,0);
});
test('missing pins do not produce fake distances, zero and dateline distances work',()=>{
 assert.equal(P.milesBetween(null,[0,0]),null);
 assert.equal(P.milesBetween([0,0],[0,0]),0);
 assert.ok(Math.abs(P.milesBetween([0,179.5],[0,-179.5])-69.09)<.02);
 const u=user();delete u.ideas.i.lat;
 assert.equal(P.mapOverview(fixture(),u,'s',{city:'a'}).base.miles,null);
});
test('city overview excludes every other layer until a city or day is chosen',()=>{
 const s=fixture(),u=user(),settings={citiesOnly:true,backups:true,unscheduled:true,away:true};
 s.activities.a={id:'a',dayId:'d',scenarioId:'s',ideaId:'local'};
 const original=structuredClone([s,u]);
 assert.deepEqual(P.mapOverview(s,u,'s',settings).visible.map(p=>p.key),['stop:a']);
 assert.deepEqual(P.mapOverview(s,u,'other',settings).visible.map(p=>p.key),['stop:b']);
 for(const scope of [{city:'a'},{day:'d'}]){
  const detail=P.mapOverview(s,u,'s',{...settings,...scope});
  assert.equal(detail.base.key,'option:o');
  assert.deepEqual(detail.visible.map(p=>p.key),['stop:a','option:o','activity:a']);
 }
 assert.deepEqual([s,u],original);
});

test('comparison isolates plans and reconciles costs without changing records',()=>{
 const s=fixture();
 s.activities.a={scenarioId:'s',name:'Garden',dayId:'d',timeBlock:'Anytime'};
 s.activities.b={scenarioId:'s',name:'Museum',dayId:'d',archived:true};
 s.activities.c={scenarioId:'other',name:'Other trip',dayId:'d'};
 s.expenses={};
 s.expenses.x={id:'x',scenarioId:'s',name:'Taxi',category:'transport',amount:20,currency:'USD'};
 s.expenses.y={id:'y',scenarioId:'s',name:'Lunch',category:'food',amount:40,coveredByAllowance:true};
 s.scenarios.s.foodAllowance=80;
 const before=structuredClone(s),r=P.comparisonPlan(s,user(),'s',{USD:1});
 assert.deepEqual(r.schedule[0].activities,['Garden']);
 assert.equal(r.schedule[0].city,'Edinburgh');
 assert.deepEqual(r.missing,['Garden']);
 assert.equal(r.priceComplete,false);
 assert.equal(r.travelComplete,false);
 assert.equal(r.budget.amount,200);
 assert.equal([...r.items.values()].flat().reduce((sum,i)=>sum+i.amount,0),r.budget.amount);
 assert.deepEqual(s,before);
});
test('differences hide only occurrences shared across every visible plan',()=>{
 const rows=[['Stay','Flight','Flight'],['Flight','Stay','Train'],['Stay','Flight']];
 assert.deepEqual(P.differingItems(rows),[['Flight'],['Train'],[]]);
 assert.deepEqual(P.differingItems([['Flight'],[]]),[['Flight'],[]]);
 assert.deepEqual(P.differingItems([['Flight'],['Flight']]),[[],[]]);
});
test('unselected and unpriced choices prevent ranking while explicit zero remains priced',()=>{
 const s=fixture();
 s.options.o.quote.amount=0;
 Object.assign(s.options.o.quote,s.options.o.fields);
 const plan=()=>P.comparisonPlan(s,user(),'s',{USD:1});
 assert.equal(plan().priceComplete,true);
 s.options.o.quote.amount=null;
 assert.equal(plan().priceComplete,false);
 assert.deepEqual(plan().missing,['Edinburgh · Hotel']);
 s.groups.g.selectedId=null;
 assert.equal(plan().decisions.length,1);
 assert.equal(plan().priceComplete,false);
});

test('day rows show the selected stay and travel without inventing days',()=>{
 const s=fixture();
 s.groups.t={id:'t',scenarioId:'s',selectedId:'train',name:'Airport train'};
 s.options.train={id:'train',groupId:'t',scenarioId:'s',type:'transport',label:'Express',fields:{startDate:'2027-09-02',duration:1}};
 const plan=P.comparisonPlan(s,user(),'s',{USD:1});
 assert.equal(plan.schedule.length,1);
 assert.deepEqual(plan.schedule[0].overnight,['Stay · Hotel']);
 assert.deepEqual(plan.schedule[0].connections,['Travel · Airport train · Express']);
 assert.equal(plan.travel.total,1);
 assert.equal(plan.travelComplete,true);
});
