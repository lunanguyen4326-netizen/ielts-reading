// One queue per exercise. Never send a blank on startup or acknowledge a stale edit.
async function pilotRequest(input) {
  const response = await fetch('/api/progress', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(input),
    cache:'no-store', signal:AbortSignal.timeout(12000)
  });
  if (!response.ok) throw Object.assign(new Error('Progress unavailable'), {status:response.status});
  const result = await response.json();
  if (!Object.hasOwn(result,'record')) throw new Error('Invalid response');
  return result.record;
}

function progressQueue({exercise, profile, draft, render, persist, status, request=pilotRequest}) {
  const auth = {exercise, credential:profile.credential};
  const meta = draft.pilot ||= {revision:null, pending:{}};
  let running=false, queued=false, loaded=false, timer, conflict=null;
  const dirty = () => meta.manual || Object.keys(meta.pending).length > 0;
  const equal = (a,b) => [...new Set([...Object.keys(a),...Object.keys(b)])].every(q=>(a[q]||'')===(b[q]||''));
  function restore(row) {
    let changed=false;
    if (row) {
      const next = {...row.answers,...meta.pending};
      changed=!equal(next,draft.answers);
      if (changed) draft.graded=false;
      draft.answers=next;
    }
    meta.revision=row?.revision ?? 0;
    persist();
    if (changed) render();
  }
  async function run(save=false) {
    if (running) { queued ||= save; return; }
    running=true;
    try {
      if (!loaded) {
        status('loading');
        const row=await request({...auth,action:'load'});
        if (dirty() && meta.revision !== null && meta.revision !== (row?.revision ?? 0)) {
          // A prior response may have been lost after the database committed.
          if (row && equal(row.answers,draft.answers)) {meta.pending={};meta.manual=false;}
          else { conflict={row}; status('conflict'); return; }
        }
        loaded=true;
        restore(row);
        status(dirty()?'saving':row?'saved':'local');
        save ||= dirty();
      }
      if (!save) return;
      // The snapshot includes edits queued during the initial load.
      clearTimeout(timer);
      queued=false;
      status('saving');
      const snapshot={...draft.answers};
      const row=await request({...auth,action:'save', revision:meta.revision, answers:snapshot,
        name:profile.name, group:profile.group, title:meta.title, numbers:meta.numbers});
      if (!row?.saved_at || row.revision !== meta.revision+1) throw Error('Unconfirmed');
      meta.revision=row.revision;
      meta.manual=false;
      for (const q of Object.keys(meta.pending)) if (meta.pending[q]===snapshot[q]) delete meta.pending[q];
      persist();
      status(dirty()?'saving':'saved');
    } catch (error) {
      loaded=false;
      status('error');
    } finally {
      running=false;
      if (queued && !conflict) { queued=false; void run(true); }
    }
  }
  return {
    load:()=>run(),
    edit(changes,title,numbers,immediate=false) {
      Object.assign(meta.pending,changes);
      if (immediate && loaded) meta.manual=true;
      meta.title=title; meta.numbers=numbers;
      persist();
      clearTimeout(timer);
      if (conflict) { status('conflict'); return; }
      status('saving');
      if (immediate) return run(true);
      timer=setTimeout(()=>run(true),1400);
    },
    resolve(keep) {
      const {row}=conflict;
      conflict=null; queued=false; loaded=true;
      if (!keep) {meta.pending={};meta.manual=false;}
      restore(row);
      if (keep) return run(true);
      status(row?'saved':'local');
    }
  };
}

function startPilot({getState, current, numbers, refresh, persist}) {
  const $=id=>document.getElementById(id);
  const key='ielts.pilot.identity.v1';
  const queues=new Map();
  let profile;
  try { profile=JSON.parse(localStorage.getItem(key)); } catch {}
  const messages={loading:'Đang tải tiến độ...',saving:'Đang lưu...',saved:'Đã lưu trên hệ thống',
    error:'Chưa lưu được — Thử lại',local:'Bản nháp trên thiết bị',conflict:'Có bản mới hơn — Kiểm tra'};
  function show(state) {
    $('pilotState').textContent=messages[state];
    $('pilotState').style.color=['error','conflict'].includes(state)?'var(--danger, #b42318)':'';
    $('pilotSave').disabled=state==='loading';
    $('pilotSave').textContent=state==='error'?'Thử lại':state==='conflict'?'Kiểm tra':'Lưu tiến độ';
  }
  function open(doc) {
    if (!profile) return;
    $('studentNameInput').value=profile.name;
    const draft=getState(doc.docId);
    draft.studentName=profile.name;
    let item=queues.get(doc.docId);
    if (item) {show(item.state);return;}
    item={state:'loading'};
    queues.set(doc.docId,item);
    item.queue=progressQueue({exercise:doc.docId,profile,draft,persist,
      render(){if(current()?.docId===doc.docId) refresh();},
      status(state){item.state=state;if(current()?.docId===doc.docId) show(state);}
    });
    item.queue.load();
  }
  function change(doc,changes,manual=false) {
    const item=queues.get(doc.docId);
    if (item) item.queue.edit(changes,doc.title,numbers(doc),manual);
  }
  $('pilotSave').onclick=()=>{
    if (!profile) return $('pilotIdentity').showModal();
    const doc=current(), item=queues.get(doc.docId);
    if (item.state==='conflict') {
      if (confirm('Có bản mới hơn trên hệ thống. Tải bản đó và bỏ thay đổi trên máy này?')) item.queue.resolve(false);
      else if (confirm('Gộp các câu đã sửa trên máy này vào bản mới hơn và lưu?')) item.queue.resolve(true);
      return;
    }
    // Retry a failed initial read before considering a manual write.
    if (item.state==='error') return item.queue.load();
    change(doc,{},true);
  };
  $('pilotForm').onsubmit=e=>{
    e.preventDefault();
    const name=$('pilotName').value.trim(), group=$('pilotClass').value.trim();
    if (!name) return $('pilotName').focus();
    try {
      const credential=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
      const next={name,group,credential};
      localStorage.setItem(key,JSON.stringify(next));
      profile=next;
      $('pilotIdentity').close();
      open(current());
    } catch { $('pilotWarning').textContent='Không lưu được mã trên máy. Hãy bật bộ nhớ trình duyệt và thử lại.'; }
  };
  $('pilotIdentity').oncancel=e=>e.preventDefault();
  $('studentNameInput').readOnly=true;
  $('studentNameInput').title='Tiến độ gắn với trình duyệt này. Xóa dữ liệu hoặc đổi thiết bị có thể làm mất quyền truy cập.';
  $('pilotBar').hidden=false;
  $('savePill').hidden=true;
  if (!profile?.name || !/^[a-f0-9]{64}$/.test(profile.credential)) {
    profile=null;
    $('pilotIdentity').showModal();
  } else open(current());
  return {open,change};
}
