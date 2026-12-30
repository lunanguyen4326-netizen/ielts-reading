import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
import adapter from '../api/progress.ts';

const read = path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
const html=read('index.html'), teacher=read('teacher.html');
const docs=JSON.parse(html.match(/id="APP_DATA_PAYLOAD"[^>]*>(.*?)<\/script>/s)[1]).docs;
const token=()=>randomBytes(32).toString('hex');
const password=token(), key='sb_secret_'+token();
Object.assign(process.env,{SUPABASE_SERVICE_ROLE_KEY:key,SUPABASE_URL:'https://mock.invalid',TEACHER_PASSWORD:password});
const api=body=>adapter.fetch(new Request('https://site.invalid/api/progress',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
}));
const rows=new Map();
let failed=false, calls=0;
globalThis.fetch=async(url,options)=>{
  if(typeof url==='string'){
    assert.equal(url,'/api/progress');
    return api(JSON.parse(options.body));
  }
  assert.equal(url.origin,'https://mock.invalid');
  assert.equal(options.headers.apikey,key);
  calls++;
  if(failed) throw Error('Unavailable');
  const q=url.searchParams;
  const value=k=>q.get(k)?.slice(3);
  const fields=q.get('select').split(',');
  const project=r=>Object.fromEntries(fields.map(k=>[k,r[k]]));
  const input=JSON.parse(options.body||'{}');
  const id=(input.owner_hash||value('owner_hash'))+':'+(input.exercise_id||value('exercise_id'));
  const old=rows.get(id);
  if(options.method==='GET'){
    const result=q.has('owner_hash')?(old?[old]:[]):[...rows.values()];
    return Response.json(result.map(project));
  }
  if(options.method==='POST' && old) return Response.json({}, {status:409});
  if(options.method==='PATCH' && (!old || old.revision!==Number(value('revision')))) return Response.json([]);
  const row={...old,...input,revision:(old?.revision||0)+1,saved_at:new Date().toISOString()};
  rows.set(id,row);
  return Response.json([project(row)]);
};
const ctx=vm.createContext({fetch:globalThis.fetch,AbortSignal,setTimeout,clearTimeout});
vm.runInContext(read('pilot.js'),ctx);
const [one,two]=docs.map(d=>d.docId);
const base={action:'save',name:'An',group:'A',exercise:one,numbers:[1,2,3],title:'Test',answers:{1:'A'},revision:0};
function client(credential,exercise=one,draft={answers:{}},request){
  const states=[];
  const q=ctx.progressQueue({exercise,profile:{credential,name:'An',group:'A'},draft,
    persist(){},render(){},status:s=>states.push(s),request});
  return {q,states,draft,save(value){
    draft.answers[1]=value;
    return q.edit({1:value},'Test',[1,2,3],true);
  }};
}
test('inline scripts and built-in exercise IDs',()=>{
  for(const page of [html,teacher]) new vm.Script(page.match(/<script>(.*?)<\/script>/s)[1]);
  assert.equal(new Set(docs.map(d=>d.docId)).size,10);
  assert.equal(docs.reduce((n,d)=>n+Object.keys(d.answerKey).length,0),134);
});
test('unauthorized actions never reach the REST endpoint',async()=>{
  const start=calls;
  for(const input of [{action:'teacher'},{action:'teacher',password:'incorrect'},{action:'load',exercise:one,name:'An'},base]){
    assert.equal((await api(input)).status,401);
  }
  assert.equal(calls,start);
});
test('same label, isolated owners, 10 exercises, fresh clients and teacher view',async()=>{
  const a=token(),b=token();
  for(const d of docs){
    const c=client(a,d.docId);
    await c.q.load();
    assert.equal(c.states.at(-1),'local');
    await c.save(d.docId);
    assert.equal(c.states.at(-1),'saved');
  }
  for(const d of docs){
    const c=client(a,d.docId);
    await c.q.load();
    assert.equal(c.draft.answers[1],d.docId);
  }
  const other=client(b);
  await other.q.load();
  assert.equal(other.draft.answers[1],undefined);
  await other.save('B');
  const first=await (await api({action:'load',credential:a,exercise:one,owner_hash:b})).json();
  assert.equal(first.record.answers[1],one);
  assert.deepEqual(Object.keys(first.record).sort(),['answers','revision','saved_at']);
  const report=await (await api({action:'teacher',password})).json();
  assert.equal(report.records.length,11);
  assert(report.records.every(r=>r.student_name==='An'&&r.class_name==='A'&&r.saved_at&&!r.owner_hash));
  assert.deepEqual(report.records.filter(r=>r.exercise_id===one).map(r=>r.answers[1]),[one,'B']);
  assert.deepEqual(report.records[0].question_numbers,[1,2,3]);
});
test('failed save retains visible draft and pending edits survive reopening',async()=>{
  const id=token(), c=client(id);
  await c.q.load();
  failed=true;
  try {await c.save('retained');} finally {failed=false;}
  assert.equal(c.states.at(-1),'error');
  assert.equal(c.draft.answers[1],'retained');
  const reopened=client(id,one,structuredClone(c.draft));
  await reopened.q.load();
  assert.equal(reopened.states.at(-1),'saved');
  const other=client(id);
  await other.q.load();
  assert.equal(other.draft.answers[1],'retained');
});
test('stale update cannot replace a newer revision',async()=>{
  const credential=token();
  assert.equal((await api({...base,credential})).status,200);
  assert.equal((await api({...base,credential})).status,409);
  assert.equal((await api({...base,credential,answers:{1:'B'},revision:1})).status,200);
  assert.equal((await api({...base,credential,revision:1})).status,409);
  const c=client(credential);
  await c.q.load();
  assert.equal(c.draft.answers[1],'B');
});
test('late initial read merges pending edits, saving is serialized',async()=>{
  const requests=[];
  const c=client(token(),two,{answers:{}},input=>new Promise(resolve=>requests.push({input,resolve})));
  const pending=c.q.load();
  await c.save('first');
  assert.equal(requests.length,1);
  requests[0].resolve({answers:{2:'existing'},revision:1});
  await new Promise(setImmediate);
  assert.equal(requests[1].input.answers[2],'existing');
  await c.save('latest');
  assert.equal(requests.length,2);
  requests[1].resolve({saved_at:'now',revision:2});
  await pending;
  assert.equal(requests[2].input.answers[1],'latest');
  assert.equal(requests[2].input.revision,2);
  requests[2].resolve({saved_at:'later',revision:3});
  await new Promise(setImmediate);
  assert.equal(c.states.at(-1),'saved');
});

// Minimal event targets, with real page scripts and separate storage for each session.
// No layout or browser rendering is simulated.
function element(){
  const noop=()=>{};
  return {value:'',style:{setProperty:noop},dataset:{},textContent:'',children:[],
    set innerHTML(s){this.markup=s;this.children=[]},get innerHTML(){return this.markup||''},
    classList:{add:noop,remove:noop,contains:()=>false,toggle:noop},
    querySelector:()=>null,querySelectorAll:()=>[],addEventListener:noop,setAttribute:noop,removeAttribute:noop,
    appendChild(x){this.children.push(x)},append(x){this.children.push(x)},focus:noop,
    showModal(){this.open=true},close(){this.open=false},replaceChildren(){this.children=[]},
    insertRow(){const row=element();this.children.push(row);return row},
    insertCell(){const cell=element();this.children.push(cell);return cell}
  };
}
function session(storage,page=html){
  const nodes=Object.fromEntries([...page.matchAll(/\sid="([\w-]+)"/g)].map(m=>[m[1],element()]));
  const noop=()=>{};
  const document={...element(),body:element(),documentElement:element(),getElementById:id=>nodes[id]||null,createElement:element};
  if(page===html){
    nodes.APP_DATA_PAYLOAD.textContent=JSON.stringify({docs,appConfig:{}});
    nodes.ctrl=Object.assign(element(),{dataset:{q:'1'},closest:()=>null});
    nodes.questionsBody.querySelectorAll=s=>s.includes('.q-input')?[nodes.ctrl]:[];
  }
  const browser={document,URLSearchParams,TextEncoder,TextDecoder,btoa,atob,console,crypto,AbortSignal,
    location:{search:'',protocol:'https:'},fetch:globalThis.fetch,addEventListener:noop,
    setTimeout:(f,ms)=>ms===1400?setTimeout(f,ms):null,clearTimeout,clearInterval:noop,setInterval:noop,
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
    sessionStorage:{getItem:()=>null,setItem:noop,removeItem:noop}};
  browser.window=browser;
  vm.createContext(browser);
  if(page===html) vm.runInContext(read('pilot.js'),browser);
  vm.runInContext(page.match(/<script>(.*?)<\/script>/s)[1],browser);
  return nodes;
}
const settle=()=>new Promise(setImmediate);
const event={preventDefault(){}};
test('student form, manual save, fresh storage contexts, autosave, retry and teacher details',async()=>{
  const stores=[new Map(),new Map()];
  for(const [i,store] of stores.entries()){
    const s=session(store);
    assert(s.pilotIdentity.open);
    s.pilotName.value='Pilot '+i;
    s.pilotClass.value='6A';
    s.pilotForm.onsubmit(event);
    await settle();
    assert.equal(s.pilotState.textContent,'Bản nháp trên thiết bị');
    s.ctrl.value='A'; s.ctrl.oninput();
    const sheet=s.answerSheetGrid.children[1].children[1];
    sheet.value='B'; sheet.oninput();
    assert.equal(s.pilotState.textContent,'Đang lưu...');
    if(i===0) s.pilotSave.onclick();
    else await new Promise(r=>setTimeout(r,1550));
    await settle();
    assert.equal(s.pilotState.textContent,'Đã lưu trên hệ thống');
    // Remove draft only, retaining the opaque browser credential to force a server read.
    store.delete('ielts_studio_master_v2_student');
    const back=session(store);
    await settle();
    assert.equal(back.ctrl.value,'A');
    assert.equal(back.answerSheetGrid.children[1].children[1].value,'B');
    back.unitSelect.value=two;back.unitSelect.onchange();await settle();
    assert.equal(back.ctrl.value,'');
    back.unitSelect.value=one;back.unitSelect.onchange();
    assert.equal(back.ctrl.value,'A');
    failed=true;
    try{
      back.ctrl.value='C';back.ctrl.oninput();back.pilotSave.onclick();await settle();
      assert.equal(back.pilotState.textContent,'Chưa lưu được — Thử lại');
      assert.equal(back.ctrl.value,'C');
    }finally{failed=false}
    back.pilotSave.onclick();await settle();
    assert.equal(back.pilotState.textContent,'Đã lưu trên hệ thống');
  }
  const t=session(new Map(),teacher);
  t.password.value='wrong';t.auth.onsubmit(event);await settle();
  assert.equal(t.list.children.length,0);
  t.password.value=password;t.auth.onsubmit(event);await settle();
  const students=t.list.children.filter(r=>r.children[0].textContent.startsWith('Pilot '));
  assert.equal(students.length,2);
  for(const tr of students){
    assert.equal(tr.children[3].textContent,'2/14');
    tr.children.at(-1).children[0].onclick();
    assert.equal(t.answers.children.length,14);
    assert.deepEqual(t.answers.children.slice(0,3).map(r=>r.children[1].textContent),['C','B','Chưa trả lời']);
  }
  t.logout.onclick();assert.equal(t.list.children.length,0);
});
test('failed initial read, retry and untouched page never erase remote progress',async()=>{
  const id=token();
  await api({...base,credential:id});
  const s=client(id);
  failed=true;
  try{await s.q.load();}finally{failed=false}
  assert.equal(s.states.at(-1),'error');
  await s.q.load();
  assert.equal(s.draft.answers[1],'A');
  assert.equal(s.draft.pilot.revision,1);
  const second=client(id);
  await second.q.load();
  await second.save('other');
  await s.save('mine');
  assert.equal(s.states.at(-1),'error');
  await s.q.load();
  assert.equal(s.states.at(-1),'conflict');
  s.q.resolve(false);
  assert.equal(s.draft.answers[1],'other');
});
