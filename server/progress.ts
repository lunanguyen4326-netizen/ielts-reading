import { createHash, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ProgressWrite, StudentResponse, TeacherResponse, TeacherRecord } from '../shared/progress.ts';
import { parseRequest, studentRecord, teacherRecord } from './validation.ts';

const digest = (value: string) => createHash('sha256').update(value).digest();
function reply(status: number, body?: StudentResponse | TeacherResponse): Response {
  return Response.json(body ?? {}, {
    status, headers: { 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff' }
  });
}

export default async function progress(req: Request): Promise<Response> {
  if (req.method !== 'POST') return reply(405);
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply(415);
  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > 64000) return reply(413);
    raw = JSON.parse(text);
  } catch { return reply(400); }

  const input = parseRequest(raw);
  if (typeof input === 'number') return reply(input);
  const {SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, TEACHER_PASSWORD: password} = process.env;
  if (input.action === 'teacher') {
    if (!password || password.length < 16 || password.length > 512) return reply(503);
    if (!timingSafeEqual(digest(password), digest(input.password))) return reply(401);
  }
  if (!url || !URL.canParse(url) || new URL(url).protocol !== 'https:' ||
      !key || !/^(?:sb_secret_[\w-]+|[\w-]+\.[\w-]+\.[\w-]+)$/.test(key)) return reply(503);

  const endpoint = new URL('/rest/v1/ielts_pilot_progress',url);
  const query = endpoint.searchParams;
  const headers: Record<string,string> = {
    apikey:key, 'Content-Type':'application/json', Prefer:'return=representation'
  };
  if (!key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + key;
  const options: RequestInit = {method:'GET', headers, signal:AbortSignal.timeout(8000), redirect:'error'};

  if (input.action === 'teacher') {
    query.set('select','student_name,class_name,exercise_id,exercise_title,question_numbers,answers,saved_at');
    query.set('order','saved_at.desc,owner_hash,exercise_id');
    query.set('limit','26');
    query.set('offset',String(input.offset ?? 0));
  } else {
    query.set('select','answers,revision,saved_at');
    const owner = digest(input.credential).toString('hex');
    // Inserts assign ownership directly. Reads and updates always filter by both key columns.
    if (input.action === 'load' || input.revision !== 0) {
      query.set('owner_hash','eq.' + owner);
      query.set('exercise_id','eq.' + input.exercise);
    }
    if (input.action === 'save') {
      const row: ProgressWrite = {
        student_name:input.name.trim(), class_name:input.group.trim(), exercise_title:input.title,
        question_numbers:input.numbers, answers:input.answers
      };
      if (input.revision === 0) {
        options.method='POST';
        options.body=JSON.stringify({...row,owner_hash:owner,exercise_id:input.exercise});
      } else {
        options.method='PATCH';
        query.set('revision','eq.' + input.revision);
        options.body=JSON.stringify(row);
      }
    }
  }

  try {
    const result = await fetch(endpoint,options);
    if (result.status === 409) return reply(409);
    if (!result.ok) return reply(502);
    const rows: unknown = await result.json();
    if (!Array.isArray(rows)) return reply(502);
    if (input.action === 'teacher') {
      const records: TeacherRecord[] = [];
      for (const item of rows.slice(0,25)) {
        const row = teacherRecord(item);
        if (!row) return reply(502);
        records.push(row);
      }
      return reply(200,{records,more:rows.length > 25});
    }
    if (!rows.length) return input.action === 'save' ? reply(409) : reply(200,{record:null});
    if (rows.length !== 1) return reply(502);
    const record = studentRecord(rows[0]);
    if (!record) return reply(502);
    if (input.action === 'save' && (record.revision !== input.revision+1 ||
        !isDeepStrictEqual(record.answers,input.answers))) return reply(502);
    return reply(200,{record});
  } catch { return reply(502); }
}
