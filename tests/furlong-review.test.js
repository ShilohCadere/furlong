const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../static/planner-core.js'),P=require('../static/planner-presentation.js');
const fixture=()=>({meta:{currency:'USD'},scenarios:{a:{id:'a',budget:1600,foodAllowance:200},b:{id:'b',budget:1000}},groups:{g:{id:'g',scenarioId:'a',selectedId:'o',type:'hotel'},h:{id:'h',scenarioId:'b',selectedId:'t',type:'transport'}},options:{},bookings:{},payments:{},expenses:{},stops:{},days:{},activities:{}});
test('overnight section excludes checkout and uses the real reservation dates',()=>{
 const s=fixture();
 const o={type:'hotel',bookingId:'b',fields:{startDate:'2027-09-01',endDate:'2027-09-05'}};
 s.bookings.b={id:'b',fields:{startDate:'2027-09-02',endDate:'2027-09-04'}};
 assert.equal(P.lodgingForNight(s,o,'2027-09-01'),null);
 assert.deepEqual(P.lodgingForNight(s,o,'2027-09-03'),{start:'2027-09-02',end:'2027-09-04',night:2,nights:2});
 assert.equal(P.lodgingForNight(s,o,'2027-09-04'),null);
});
test('category totals reconcile with the estimate without counting allowance-covered expenses twice',()=>{
 const s=fixture();
 s.options.o={id:'o',type:'hotel',quote:{amount:150,currency:'USD',basis:'room-night',quantity:2,units:3}};
 s.expenses.e={id:'e',scenarioId:'a',category:'food',amount:25,currency:'USD',coveredByAllowance:true};
 s.expenses.f={id:'f',scenarioId:'a',category:'food',amount:40,currency:'USD'};
 const rows=P.budgetCategories(s,'a',{USD:1});
 assert.deepEqual(rows,[{label:'Accommodation',amount:900,unknown:0},{label:'Food',amount:240,unknown:0}]);
 assert.equal(rows.reduce((sum,r)=>sum+r.amount,0),C.budget(s,'a',{USD:1}).amount);
});
test('whole-journey quote does not become a first-leg charge or erase separate pricing',()=>{
 const s=fixture(),quote=amount=>({amount,currency:'USD',basis:'total'});
 const o={id:'journey',type:'flight',fields:{priceCoversLegs:true},quote:quote(550),parts:[{id:'first',quote:quote(null)},{id:'second',quote:quote(null)}]};
 assert.equal(C.cost(s,o,{USD:1}).amount,550);
 assert.equal(C.cost(s,o,{USD:1}).unknown,false);
 o.parts[0].quote=quote(200);
 assert.equal(C.cost(s,o,{USD:1}).amount,200);
 assert.equal(C.cost(s,o,{USD:1}).unknown,true);
});
test('comparison shows changed nights, route order and new stops',()=>{
 const a=[{name:'Dublin',nights:3},{name:'Glencoe',nights:4},{name:'London',nights:3}];
 const b=[{name:'Dublin',nights:3},{name:'London',nights:3},{name:'Glencoe',nights:2},{name:'Portree',nights:2}];
 assert.deepEqual(P.stopChanges(a,b),['Glencoe · 2 nights fewer','Adds Portree','Changes stop order']);
});
test('longest travel day uses dated legs and includes a known connection',()=>{
 const s=fixture();
 s.options.t={id:'t',type:'flight',parts:[
 {id:'first',fields:{startDate:'2027-08-29',departureTime:'11:22',originZone:'America/Chicago',endDate:'2027-08-29',arrivalTime:'14:39',destinationZone:'America/New_York'}},
 {id:'second',fields:{startDate:'2027-08-29',departureTime:'18:30',originZone:'America/New_York',endDate:'2027-08-30',arrivalTime:'06:30',destinationZone:'Europe/Dublin'}}]};
 const result=P.travelDurations(s,'b');
 assert.equal(result.unknown,0);
 assert.equal(result.longest.date,'2027-08-29');
 assert.equal(Math.round(result.total*60),788);
});
