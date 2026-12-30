import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import adapter from '../api/progress.ts';

const credential=randomBytes(32).toString('hex');
const password=randomBytes(24).toString('hex');
const secret='sb_secret_'+randomBytes(24).toString('hex');
const url='https://class.invalid/api/progress';
const load={action:'load',credential,exercise:'unit_1'};
const save={...load,action:'save',name:'Pilot',group:'A',title:'One',numbers:[1,2],revision:0,answers:{1:'yes'}};
const call=body=>adapter.fetch(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));
const success={revision:1,saved_at:'2026-12-30T03:00:00.123456+00:00',answers:{1:'yes'}};
const teacher={action:'teacher',password};
let requests,reply;
test.beforeEach(()=>{
  Object.assign(process.env,{SUPABASE_URL:'https://mock.invalid',SUPABASE_SERVICE_ROLE_KEY:secret,TEACHER_PASSWORD:password});
  requests=[];
  reply=[];
  globalThis.fetch=async(endpoint,options)=>{
    requests.push({endpoint,options});
    return Response.json(reply);
  };
});

test('Vercel adapter rejects malformed or oversized input before REST',async()=>{
  assert.equal((await adapter.fetch(new Request(url))).status,405);
  assert.equal((await adapter.fetch(new Request(url,{method:'POST',body:'bad'}))).status,415);
  const invalid=new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{'});
  assert.equal((await adapter.fetch(invalid)).status,400);
  assert.equal((await call({name:'x'.repeat(64000)})).status,413);
  for(const input of [null,[],{action:'unknown'},{...load,exercise:'bad id'},
      {...save,numbers:[1,1]}, {...save,numbers:[0]}, {...save,revision:-1},
      {...save,answers:{3:'x'}},{...save,answers:{1:42}},{...save,answers:{1:'x'.repeat(1001)}},
      {...save,group:'x'.repeat(81)},{...teacher,offset:-1}]){
    assert.equal((await call(input)).status,400);
  }
  assert.equal(requests.length,0);
});
test('secret key only in apikey, legacy JWT in both headers',async()=>{
  const legacy=['header','payload','signature'].map(x=>Buffer.from(x).toString('base64url')).join('.');
  for(const key of [secret,legacy]){
    process.env.SUPABASE_SERVICE_ROLE_KEY=key;
    const response=await call(load);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    const {endpoint,options}=requests.at(-1);
    assert.equal(endpoint.pathname,'/rest/v1/ielts_pilot_progress');
    assert.ok(options.headers.apikey===key);
    assert.ok(key===secret ? !('Authorization' in options.headers) : options.headers.Authorization==='Bearer '+key);
    assert.equal(endpoint.searchParams.get('exercise_id'),'eq.unit_1');
    assert.ok(endpoint.searchParams.get('owner_hash')==='eq.'+createHash('sha256').update(credential).digest('hex'));
  }
});
test('backend fails closed on unsafe configuration',async()=>{
  process.env.TEACHER_PASSWORD='short';
  assert.equal((await call(teacher)).status,503);
  process.env.SUPABASE_URL='http://mock.invalid';
  assert.equal((await call(load)).status,503);
  process.env.SUPABASE_URL='https://mock.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY='sb_publishable_invalid';
  assert.equal((await call(load)).status,503);
  assert.equal(requests.length,0);
});
test('wrong, missing or ambiguous confirmation cannot acknowledge a save',async()=>{
  for(const data of [null,{},[null],[success,success],[{...success,revision:3}],
    [{...success,saved_at:'invalid'}],[{...success,answers:{1:'no'}}],[{...success,answers:{1:1}}]]){
    reply=data;
    assert.equal((await call(save)).status,502);
  }
  reply=[{...success,owner_hash:'private',answerKey:'private'}];
  assert.deepEqual(await (await call(save)).json(),{record:success});
  assert.deepEqual(await (await call(load)).json(),{record:success});
});
test('teacher results validated and password checked again on pagination',async()=>{
  const row={student_name:'Pilot',class_name:'A',exercise_id:'unit_1',exercise_title:'One',
    question_numbers:[1,2],saved_at:success.saved_at,answers:save.answers};
  reply=Array(26).fill({...row,owner_hash:'private'});
  const page=await (await call(teacher)).json();
  assert.equal(page.more,true);
  assert.equal(page.records.length,25);
  assert.deepEqual(page.records[0],row);
  assert.equal((await call({...teacher,offset:25,password:'wrong'})).status,401);
  assert.equal(requests.length,1);
  reply=[{...row,question_numbers:null}];
  assert.equal((await call(teacher)).status,502);
});
test('educational payload is byte-identical to the pre-B1 checkpoint',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const payload=html.match(/id="APP_DATA_PAYLOAD"[^>]*>(.*?)<\/script>/s)[1];
  assert.equal(createHash('sha256').update(payload).digest('hex'),'47d70ff0bc55868410efc37960d3484c00019e49e832b354319fbbb4009af1a9');
  assert.equal(JSON.parse(payload).docs.flatMap(d=>Object.values(d.answerKey).flatMap(v=>v.split('|'))).length,157);
});
