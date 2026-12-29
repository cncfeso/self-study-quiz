export type QuestionType = 'single' | 'multi' | 'judge';
export interface Option {
  id: string;
  text: string;
}
export interface Question {
  id: string;
  parent: string;
  stem: string;
  chapter: string;
  type: QuestionType;
  options: Option[];
  answer?: string[];
  explanation?: string;
  media?: { fileId: string; id: string }[];
  version: number;
  status: string;
  source?: any[];
  [key: string]: any;
}
export interface Member {
  id: string;
  username: string;
  role: 'admin' | 'member';
  dailyGoal: number;
  localOnly?: boolean;
}
