import type { Answers, ProgressRequest, StudentRecord, TeacherRecord } from '../shared/progress.ts';

function object(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function text(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length <= max && !v.includes('\0');
}
function exerciseId(v: unknown): v is string {
  return typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
}
function natural(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}
function questionList(v: unknown): v is number[] {
  return Array.isArray(v) && v.length >= 1 && v.length <= 100 &&
    new Set(v).size === v.length && v.every((n: unknown) => natural(n) && n >= 1 && n <= 1000);
}
function answerMap(v: unknown, questions?: number[]): v is Answers {
  if (!object(v) || Object.keys(v).length > 100) return false;
  return Object.entries(v).every(([q, answer]) =>
    /^(?:[1-9][0-9]{0,2}|1000)$/.test(q) &&
    (!questions || questions.includes(Number(q))) && text(answer, 1000));
}

export function parseRequest(v: unknown): ProgressRequest | 400 | 401 {
  if (!object(v)) return 400;
  const { action, credential, exercise, revision, name, group, title, numbers, answers } = v;
  if (action === 'teacher') {
    const {password, offset = 0} = v;
    if (!text(password,512)) return 401;
    if (!natural(offset)) return 400;
    return {action,password,offset};
  }
  if (action !== 'load' && action !== 'save') return 400;
  if (typeof credential !== 'string' || !/^[a-f0-9]{64}$/.test(credential)) return 401;
  if (!exerciseId(exercise)) return 400;
  if (action === 'load') return {action,credential,exercise};
  if (!natural(revision) || !text(name,100) || !name.trim() || !text(group,80) ||
      !text(title,300) || !title.trim() || !questionList(numbers) || !answerMap(answers,numbers)) return 400;
  return {action,credential,exercise,revision,name,group,title,numbers,answers};
}

function timestamp(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v));
}

// Always project allowed fields, even if the upstream response contains extra columns.
export function studentRecord(v: unknown): StudentRecord | null {
  if (!object(v)) return null;
  const {answers, revision, saved_at} = v;
  if (!answerMap(answers) || !natural(revision) || revision < 1 || !timestamp(saved_at)) return null;
  return {answers, revision, saved_at};
}

export function teacherRecord(v: unknown): TeacherRecord | null {
  if (!object(v)) return null;
  const {student_name, class_name, exercise_id, exercise_title, question_numbers, answers, saved_at} = v;
  if (!text(student_name,100) || !student_name.trim() || !text(class_name,80) ||
      !exerciseId(exercise_id) || !text(exercise_title,300) || !exercise_title.trim() ||
      !questionList(question_numbers) || !answerMap(answers,question_numbers) || !timestamp(saved_at)) return null;
  return {student_name, class_name, exercise_id, exercise_title, question_numbers, answers, saved_at};
}
