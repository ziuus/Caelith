import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import {stripTypeScriptTypes} from 'node:module';
const root=path.resolve(process.env.SOURCE_ROOT||'.');
const source=fs.readFileSync(path.join(root,'zen/caelestia-firefox-integration/src/extension.ts'),'utf8');
const code=stripTypeScriptTypes(source,{mode:'strip'});
const keys=[...new Set([...source.matchAll(/colours\.([A-Za-z_][A-Za-z0-9_]*)/g)].map(m=>m[1]))];
function scheme(mode,seed){
 return {name:'Synthetic theme',flavour:'test',variant:'test',mode,colours:Object.fromEntries(keys.map((k,i)=>[k,(seed+i*1111).toString(16).padStart(6,'0')]))};
}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});promise.catch(()=>{});return {promise,resolve,reject}}
const drain=()=>new Promise(resolve=>setImmediate(resolve));
function setup({optionalMissing=false,firstPostFails=false,updateBehavior=null}={}){
 const s={connects:0,updates:[],posts:[],warns:[],ports:[],startupError:null,emitErrors:[]};
 let nativeListener;
 function createPort(){
  const callbacks=[];const port={onDisconnect:{addListener:fn=>callbacks.push(fn)},disconnectEvent(){for(const cb of callbacks)cb()},postMessage(msg){if(firstPostFails&&s.ports[0]===this)throw Error('mock optional addon failure');s.posts.push({port:this,msg})}};
  s.ports.push(port);return port;
 }
 const browser={
  runtime:{connect(id){assert.equal(id,'addon@darkreader.org');s.connects++;if(optionalMissing)throw Error('mock extension unavailable');return createPort()},connectNative(name){assert.equal(name,'caelestiafox');return {onMessage:{addListener:fn=>nativeListener=fn}}}},
  theme:{update(value){s.updates.push(value);const p=updateBehavior?updateBehavior(value,s.updates.length):Promise.resolve();p?.catch(()=>{});return p}}
 };
 try{vm.runInNewContext(code,{browser,console:{log(){},warn:(...x)=>s.warns.push(x)}})}catch(e){s.startupError=e}
 function emit(msg){if(!nativeListener)return false;try{nativeListener(msg);return true}catch(e){s.emitErrors.push(e);return false}}
 return {s,emit};
}
test('optional addon unavailable does not prevent native theme listener startup or updates',async()=>{
 const a=setup({optionalMissing:true});assert.equal(a.s.startupError,null);assert.equal(a.emit(scheme('dark',100000)),true);await drain();assert.equal(a.s.updates.length,1);assert.equal(a.s.posts.length,0);
});
test('normal synthetic dark and light colors reach both theme consumers',async()=>{
 const a=setup();const dark=scheme('dark',100000),light=scheme('light',200000);a.emit(dark);await drain();a.emit(light);await drain();
 assert.equal(a.s.updates.length,2);assert.equal(a.s.posts.length,2);assert.equal(a.s.updates[0].properties.color_scheme,'dark');assert.equal(a.s.updates[1].properties.content_color_scheme,'light');assert.equal(a.s.updates[1].colors.toolbar_text,'#'+light.colours.onSurface);assert.equal(a.s.posts[1].msg.data.lightSchemeTextColor,'#'+light.colours.onSurface);
});
test('optional addon reconnects on the next theme after disconnect',async()=>{
 const a=setup();a.emit(scheme('dark',100000));await drain();a.s.ports[0].disconnectEvent();a.emit(scheme('light',200000));await drain();assert.equal(a.s.updates.length,2);assert.equal(a.s.connects,2);assert.equal(a.s.posts.length,2);assert.equal(a.s.posts[1].port,a.s.ports[1]);
});
test('optional failed post does not stop browser theming; next scheme retries connection',async()=>{
 const a=setup({firstPostFails:true});assert.equal(a.emit(scheme('dark',100000)),true);await drain();assert.equal(a.s.updates.length,1);a.emit(scheme('light',200000));await drain();assert.equal(a.s.updates.length,2);assert.equal(a.s.posts.length,1);assert.equal(a.s.connects,2);
});
test('stale disconnect from old port does not clear the replacement',async()=>{
 const a=setup({firstPostFails:true});a.emit(scheme('dark',100000));await drain();a.emit(scheme('light',200000));await drain();assert.equal(a.s.ports.length,2);a.s.ports[0].disconnectEvent();a.emit(scheme('dark',300000));await drain();assert.equal(a.s.connects,2);assert.equal(a.s.posts.at(-1).port,a.s.ports[1]);
});
test('theme changes wait in order for the actual primary update promise',async()=>{
 const pending=deferred();const a=setup({updateBehavior:(t,n)=>n===1?pending.promise:Promise.resolve()});
 a.emit(scheme('dark',100000));a.emit(scheme('light',200000));await drain();assert.equal(a.s.updates.length,1);assert.equal(a.s.posts.length,0);pending.resolve();await drain();assert.equal(a.s.updates.length,2);assert.deepEqual(Array.from(a.s.posts,p=>p.msg.data.mode),[1,0]);
});
test('primary update failure does not advertise a theme to optional addon or block next scheme',async()=>{
 const a=setup({updateBehavior:(t,n)=>n===1?Promise.reject(Error('mock primary failure')):Promise.resolve()});a.emit(scheme('dark',100000));a.emit(scheme('light',200000));await drain();assert.equal(a.s.updates.length,2);assert.equal(a.s.posts.length,1);assert.equal(a.s.posts[0].msg.data.mode,0);assert.ok(a.s.warns.length>=1);
});
test('one well-formed scheme uses existing color mappings and one prefix',async()=>{
 const a=setup();const data=scheme('dark',123456);a.emit(data);await drain();assert.equal(a.s.updates[0].colors.ntp_background,'#'+data.colours.surface);assert.equal(a.s.updates[0].colors.tab_line,'#'+data.colours.surfaceContainer);assert.equal(a.s.posts[0].msg.data.darkSchemeBackgroundColor,'#'+data.colours.surface);
});
