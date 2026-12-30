export type Answers = Record<string, string>;

interface Student {
  credential: string;
  exercise: string;
}
export interface LoadRequest extends Student { action: 'load' }
export interface SaveRequest extends Student {
  action: 'save';
  revision: number;
  name: string;
  group: string;
  title: string;
  numbers: number[];
  answers: Answers;
}
export interface TeacherRequest {
  action: 'teacher';
  password: string;
  offset?: number;
}
export type ProgressRequest = LoadRequest | SaveRequest | TeacherRequest;

export interface ProgressRow {
  owner_hash: string;
  exercise_id: string;
  student_name: string;
  class_name: string;
  exercise_title: string;
  question_numbers: number[];
  answers: Answers;
  revision: number;
  saved_at: string;
}
export type StudentRecord = Pick<ProgressRow,'answers' | 'revision' | 'saved_at'>;
export type TeacherRecord = Omit<ProgressRow,'owner_hash' | 'revision'>;
export type ProgressWrite = Omit<TeacherRecord,'exercise_id' | 'saved_at'>;
export type StudentResponse = { record: StudentRecord | null };
export type TeacherResponse = { records: TeacherRecord[]; more: boolean };
