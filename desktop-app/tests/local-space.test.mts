import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import type { Point } from '../src/renderer/lib/native-effect-scene';
const require = createRequire(import.meta.url);
const { localMap, localTrips } = require('../src/interactive/local-space') as typeof import('../src/interactive/local-space');
const { effectWorld, worldPublisher } = require('../src/interactive/effect-world');
const { WorldObjects } = require('../src/renderer/lib/world-objects');
const p = (x: number, y: number) => ({x, y});
const map = {width: 100, height: 60, cellSize: 5};
const tree = {type: 'circle' as const, x: 50, y: 30, radius: 12};

test('a screen projection changes neither the private route nor its physics', () => {
  const space = localMap({...map, obstacles:[tree]}).api;
  const from = p(5,30), to = p(95,30);
  const path = space.findPath(from, to, 2)!;
  assert(path.length > 2);
  for (const view of [{x:-500,y:10,width:200,height:120}, {x:30,y:-20,width:50,height:30}]) {
    assert.deepEqual(space.toLocal(space.toWorld(from,view),view),from);
    assert.deepEqual(space.project(tree,view),{...tree,...space.toWorld(tree,view),radius:12*view.width/100});
  }
  assert.deepEqual(space.findPath(from,to,2),path);
  assert.equal(space.nearestSurface(p(50,5))?.point.y,18);
  assert.equal(space.trajectory({...from,velocity:p(50,0),gravity:0,duration:1}).point.x,38);
});

test('walkers keep their coordinate frame when the road closes, cancel on disposal and respect reduced motion', async () => {
  const frames = new Set<(dt:number, reduced:boolean)=>void>();
  const trips = localTrips(tick => {frames.add(tick);return () => frames.delete(tick)});
  const tick = (reduced = false) => frames.forEach(f=>f(.02,reduced));
  // A blocked search can outlive a single frame on a busy machine.
  const settle = () => {
    for (let i=0;i<200 && frames.size;i++) tick();
    assert.equal(frames.size,0);
  };
  const from = p(5,30), to = p(95,30);
  trips.mount(localMap(map));
  const points:Point[] = [];
  const walk = () => trips.travelTo(from,to,{speed:100,radius:2,onMove:a=>points.push(a)});
  const first = walk();
  tick();tick();tick();
  const prior = points.at(-1)!;
  trips.mount(localMap({...map,obstacles:[tree]}));
  settle();
  assert.equal(await first,'arrived');
  assert(points.every(a=>Math.hypot(a.x-50,a.y-30)>14));
  assert(points.every((a,i)=>!i||Math.hypot(a.x-points[i-1].x,a.y-points[i-1].y)<=2.001));
  assert(prior.x>from.x);
  assert.deepEqual(points.at(-1),to);
  const lost = walk();
  tick();
  trips.mount(localMap({...map,obstacles:[{type:'rect',x:46,y:0,width:6,height:60}]}));
  settle();
  assert.equal(await lost,'unreachable');
  trips.mount(localMap(map));
  const reduced = walk();
  tick(true);
  assert.equal(await reduced,'arrived');
  const pending = [walk(),walk()];
  trips.dispose();
  assert.deepEqual(await Promise.all(pending),['cancelled','cancelled']);
  assert.equal(frames.size,0);
});

test('host carries only explicit geometry, rejects spoofed bounds and updates a pin when the box stays the same', async () => {
  const host = new WorldObjects();
  const owner = host.connect({postMessage(){}},1);
  let objects:any[] = [];
  host.connect({postMessage:(m:any)=>objects=m.worldObjects},2);
  const tick = () => new Promise(resolve=>setTimeout(resolve,1));
  const sender = worldPublisher({postMessage:(m:any)=>owner.update(m.worldObject)});
  const {world} = effectWorld(()=>objects,()=>()=>{},[],async()=>{});
  const vine = {type:'polyline',width:2,points:[p(0,0),p(20,0),p(20,20)]};
  sender.publishObject({id:'vine',shape:vine});
  await tick();
  const [a] = objects, pin = world.attach(a);
  assert.deepEqual(pin.at(.5),p(20,0));
  assert.equal(world.at(10,10).length,0);
  assert.equal(world.query({near:{...p(10,10),radius:8}}).length,0);
  assert.equal(world.intersect({...p(1,12),width:2,height:2}).length,0);
  const next = {...vine,points:[p(0,0),p(0,20),p(20,20)]};
  owner.update({id:'vine',shape:next,bounds:{...p(100,50),width:80,height:70}});
  await tick();
  assert.equal(objects[0].id,a.id);
  assert.deepEqual(objects[0].rect,a.rect);
  assert.deepEqual(pin.at(.5),p(0,20));
  assert.equal(world.intersect({...p(0,12),width:2,height:2}).length,1);
  owner.update({id:'vine',shape:{...vine,points:[p(0,0),p(NaN,1)]}});
  await tick();
  assert.deepEqual(pin.at(.5),p(0,20));
  owner.dispose();
  await tick();
  assert.equal(pin.at(1),null);
  assert.equal(pin.reason,'object-removed');
});

test('a flight can cross the empty corner of a circle but cannot pass through its center', () => {
  const a = {kind:'object',id:1,owner:'test',objectId:'tree',rect:{x:38,y:18,width:24,height:24},shape:tree};
  const {world} = effectWorld(()=>[a],()=>()=>{},[],async()=>{});
  const fly = {movement:'fly',allowIntermediateSurfaces:false};
  assert(world.planRoute(p(32,26),p(44,14),fly));
  assert.equal(world.planRoute(p(32,30),p(68,30),fly),undefined);
  assert(world.planRoute(p(32,30),p(68,30),{movement:'fly'}));
});

test('reshaping the destination inside a fixed box redirects a flight to the real branch', () => {
  const {travel} = require('../src/interactive/spatial-travel');
  const branch = (points:Point[]) => ({id:1,kind:'object',owner:'v',objectId:'vine',
    rect:{x:9,y:9,width:102,height:102},shape:{type:'polyline',width:2,points}});
  const goal = branch([p(10,10),p(110,10),p(110,110)]);
  let objects = [goal];
  const {world,resolveGoal} = effectWorld(()=>objects,()=>()=>{},[],async()=>{});
  let tick: Function, last: Point|undefined, done: string|undefined;
  const animate = (fn:Function) => { tick=fn; return ()=>{} };
  travel({...world,animate,resolveGoal},p(60,0),goal,{movement:'direct',speed:20},
    (v:Point)=>last=v,(result:string)=>done=result);
  tick!(.1,false);
  objects = [branch([p(10,10),p(10,110),p(110,110)])];
  for(let i=0;i<60&&!done;i++) tick!(.1,false);
  assert.equal(done,'arrived');
  assert.deepEqual(last,p(60,109));
});

test('opening a gate during a sliced search invalidates the old unreachable result', async t => {
  let time=0;
  t.mock.method(performance,'now',()=>time+=3);
  const frames = new Set<(dt:number, reduced:boolean)=>void>();
  const trips=localTrips(fn=>{frames.add(fn);return ()=>frames.delete(fn)});
  const map={width:200,height:200,cellSize:5};
  trips.mount(localMap({...map,obstacles:[{type:'rect',x:80,y:0,width:4,height:200}]}));
  const job=trips.travelTo(p(5,5),p(195,5),{speed:500,onMove(){}});
  frames.forEach(f=>f(.02,false));
  assert.equal(frames.size,1);
  trips.mount(localMap(map));
  for(let i=0;i<200&&frames.size;i++) frames.forEach(f=>f(.02,false));
  assert.equal(frames.size,0);
  assert.equal(await job,'arrived');
});

test('a moving decoration cannot starve a sliced search', async t => {
  let time=0;
  t.mock.method(performance,'now',()=>time+=3);
  const frames = new Set<(dt:number, reduced:boolean)=>void>();
  const trips=localTrips(fn=>{frames.add(fn);return ()=>frames.delete(fn)});
  const update = (x:number) => trips.mount(localMap({width:200,height:200,cellSize:5,
    obstacles:[{type:'rect',x:80,y:0,width:4,height:160},{type:'circle',x,y:190,radius:3}]}));
  update(15);
  const job=trips.travelTo(p(5,5),p(195,5),{speed:500,onMove(){}});
  for(let i=0;i<200&&frames.size;i++) {
    update(15+i%2);
    frames.forEach(f=>f(.02,false));
  }
  assert.equal(frames.size,0);
  assert.equal(await job,'arrived');
});