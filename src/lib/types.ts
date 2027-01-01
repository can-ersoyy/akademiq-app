export type Category = 'lecture' | 'exercise' | 'exam' | 'solution' | 'hint' | 'supplement' | 'other' | 'note'

/** Where a problem starts in a PDF. y is a fraction of the page height, from the top. */
/** How hard AI was asked to make something, see level.ts. */
export type Level = 'easy' | 'medium' | 'hard' | 'advanced'

export interface Marker {
  id: string
  label: string
  title: string
  points: number | null
  page: number
  y: number
  /** Only for problems written by AI, since there is a choice. */
  level?: Level
  /** A boundary that belongs to no problem, such as scratch paper. */
  skip?: boolean
  /** A problem of an earlier version of the sheet that has no sure place in this one. It stays, because the person worked on it: these are its pages. */
  was?: { sha: string; slices: Slice[] }
}

/** Readable band of each page, without running headers and footers. */
export interface PageBand { top: number; bottom: number }

export interface Slice { page: number; y0: number; y1: number }

export interface CourseRec {
  id: string
  title: string
  lang: 'de' | 'en'
  moodleKey: string | null
  createdAt: number
  importedAt: number
  /** Place on the main page. Missing until the person sorts the courses. */
  position?: number
  /** How the course began, if not from course files. */
  from?: 'topic' | 'book' | 'paper' | 'link'
  /** AI adds tips and visuals to topics that were written without. */
  extras?: boolean
  /** AI adds practice problems to every topic. */
  practice?: boolean
  /** When it was put into the archive. 0 or missing: it is not there. */
  archived?: number
  /** The language in which the course is read. Empty or missing: the original. */
  show?: string
  /** True: the original and the translation stand next to each other, paragraph by paragraph. */
  side?: boolean
  /** Languages into which it was translated, at least in part. */
  langs?: string[]
  /** Written by the AI on a device, not by the cloud. */
  by?: 'device'
  /** The day of the exam, as YYYY-MM-DD. The plan for each day is made from it. */
  exam?: string
  /** What AI found out about the past exams of the course, see forensics.ts. */
  fingerprint?: Fingerprint
  /** What the person says about the course. The AI takes it into account. */
  info?: string
  /** How long its topics get. Missing: the usual length. */
  depth?: Depth
  /** False: AI does not look things up in open sources for topics that have lecture pages. */
  web?: boolean
  /** Websites that AI reads for this course. */
  sites?: { url: string; title: string }[]
  /** False if the person does not want AI to write this course. */
  ai?: boolean
  deleted?: boolean
}

/** What an exam asks for: proofs, calculations, understanding, or edge cases that are easy to get wrong. */
export type ExamStyle = 'proof' | 'calculation' | 'concept' | 'trick'
/** A topic of the course, or only a name if the course has no topic for it. */
export interface TopicRef { id?: string; title: string }
/** How the professor of a course sets exams, as AI read it from the past ones. */
export interface Fingerprint {
  /** Which versions of which exams it was made from. */
  sig: string
  exams: number
  /** Shares in percent, together 100. Missing: the AI gave none. */
  styles?: Record<ExamStyle, number>
  habits: string[]
  traps: { title: string; text: string }[]
  combos: { topics: TopicRef[]; text: string }[]
  phrases: string[]
  likely: { topic: TopicRef; level: 'high' | 'medium'; why: string }[]
  model: string
  at: number
}

export interface FileRec {
  id: string
  courseId: string
  path: string
  name: string
  folder: string
  order: number
  sha: string
  size: number
  mime: string
  category: Category
  /** The sheet or exam that this solution, hint or handout belongs to. */
  forId: string | null
  /** Set once the person corrects the sorting: imports then leave it alone. */
  sortedByHand?: boolean
  /** Sorted by the AI from its content: file names then no longer decide. */
  sortedByAi?: boolean
  markers: Marker[]
  bands: PageBand[]
  splitByHand?: boolean
  /** The version of the file in which AI already looked for problems. */
  splitTried?: string
  /** The whole sheet stays as a page of its own, because the person already wrote on it. */
  whole?: boolean
  /** Sheet text before the first problem, given to the AI as context. */
  intro?: string
  /** Only these pages of the PDF belong to it, for example one chapter of a book. */
  part?: { from: number; to: number }
  /** Written by AI for this topic: practice problems, with their text in the typeset records, or a notebook. */
  topicId?: string
  /** Practice problems that are variants of one exercise: the key of that exercise. */
  variantOf?: string
  /** All topics of a notebook that is about more than one. `topicId` is then the first of them. Empty: written by AI, for topics that were deleted. */
  topicIds?: string[]
  /** A voice note, and the key of the problem it belongs to. */
  voice?: { problem: string; seconds: number; at: number; title?: string; text?: string }
  /** Set on a version that a newer zip replaced. */
  replacedBy?: string
  deleted?: boolean
}

/** `line` is an even line with sharp corners, for shapes. */
export type Nib = 'ball' | 'fountain' | 'brush' | 'pencil' | 'dash' | 'line'

/** Flat [x, y, pressure] triples: x and y in tenths of a page unit, pressure 0-100. */
export interface Stroke {
  id: string
  t: 'pen' | 'marker' | 'image'
  /** A picture: its file. `p` then holds its upper left and lower right corner. */
  img?: string
  c: string
  w: number
  p: number[]
  /** Which pen it was. Missing: the ink pen, as in all strokes from before 24 December 2026. */
  n?: Nib
  /** Written after the time of an exam was up. */
  late?: boolean
  /** When it was begun, in milliseconds. Missing in strokes from before December 2026. */
  at?: number
}

export interface InkRec {
  id: string
  courseId: string
  strokes: Stroke[]
  removed: string[]
}

/** An answer written with the keyboard, in Markdown with LaTeX. The id is the key of the problem, see typed.ts. */
export interface TypedRec { id: string; courseId: string; text: string; at: number; /** Code written for the problem, its language, and what the last run of it printed. */ code?: string; codeLang?: string; codeOut?: string }

export interface ProgressRec {
  id: string
  courseId: string
  status: 'open' | 'started' | 'done'
  pages: number
  at: number
}

/** What the check drew on the pages of the student: a red pen mark, in the picture of one of their pages. */
export interface CheckMark { /** Which page of the student's work, counting from 0 in the order they were sent. */ image: number; /** In 1000ths of the page picture: from top, from left, to bottom, to right. */ box: [number, number, number, number]; shape: 'circle' | 'underline' | 'box'; note: string; kind: 'good' | 'wrong';
  /** The written line it belongs to, counting from 1. `box` is then the exact box of its ink. Missing in checks from before 25 December 2026: there the AI guessed the box. */
  line?: number;
  /** Set by the app when the check is kept: the page it was drawn on, and the part of it that the picture showed. So a mark stays with its page however the pages change later. */
  page?: string; band?: [number, number] }
/** A mark as the AI gives it: only the number of a line, or in older answers a box. */
export type AiMark = Omit<CheckMark, 'box' | 'shape'> & Partial<Pick<CheckMark, 'box' | 'shape'>>
export interface CheckRec {
  id: string
  courseId: string
  problemId: string
  at: number
  score: number
  good: string[]
  wrong: { what: string; fix: string }[]
  summary: string
  model: string
  official: boolean
  /** The marks that were drawn on the writing, newest way of checking only. */
  marks?: CheckMark[]
  /** The exam it was written in, if it was one. */
  exam?: string
}

export interface AiSolutionRec {
  id: string
  courseId: string
  text: string
  model: string
  at: number
}

/** Seconds studied in a course on one day, counted by one device. */
export interface TimeRec { id: string; courseId: string; day: string; seconds: number }

/** Something that happened with a problem. see: its solution was opened, sec: `v` seconds were spent on it, help: aka was asked. */
export interface LogEntry { t: number; k: string; e: string; v?: number; /** What it is about, such as the check it corrects. */ of?: string }
/** What happened in a course on one day, noted by one device. Other values of `e` than today's are kept as they are. */
export interface LogRec { id: string; courseId: string; day: string; list: LogEntry[] }

/** When a card or an explained term should come back again. The id says which one it is. */
export interface ReviewRec { id: string; courseId: string;
  /** The day it is due, as YYYY-MM-DD. */
  due: string;
  /** The interval in days that was last used. */
  days: number;
  /** How often in a row it came back and was remembered. */
  n: number;
  /** How the interval grows, from 1.3 to 3. */
  factor: number; at: number }

export interface ExamMark { points: number; good: string[]; wrong: { what: string; fix: string }[]; summary: string; model: string; official?: boolean; empty?: boolean;
  /** The result with what was written after the time was up. */
  late?: ExamMark }
/** One try at a past exam, written against the clock. */
export interface AttemptRec {
  id: string
  courseId: string
  /** The exam as it was at the start. */
  file: FileRec
  minutes: number
  startedAt: number
  /** Milliseconds before `since`, and when the clock was last started. null: it stands still. */
  used: number
  since: number | null
  pauses: number
  /** up: the time is over and the person decides. late: writing on after that. */
  state: 'running' | 'up' | 'late' | 'done'
  /** There is a copy of what was written in time. */
  frozen: boolean
  marks: Record<string, ExamMark>
  /** Points the person gave instead of the AI. */
  own?: Record<string, number | null>
  at: number
  deleted?: boolean
}

/** The hints given for one problem, oldest first. The id is the key of the problem. */
export interface HintRec { id: string; courseId: string; list: { id: string; at: number; text: string; model: string }[] }

/** A term in a text that the person had explained. It stays underlined there. */
export interface TermRec { id: string; courseId: string;
  /** Which text, and which paragraph block of it. */
  place: string; start: number; quote: string; term: string; around: string; text: string; model: string; at: number;
  /** True: an easier wording of the passage, not an explanation of a term. */
  simpler?: boolean }

/** One text of a course in another language. `what` names the original, `sig` says from which version of it. */
export interface TranslationRec { id: string; courseId: string; lang: string; what: string; sig: string;
  /** The pieces in order. null: could not be translated, so the original is shown. */
  texts: (string | null)[]; model: string; at: number }

export interface ChatMessage { id: string; role: 'user' | 'ai'; text: string; at: number; /** The text of the course that a question is about. */ quote?: string; model?: string; /** What the tutor looked at. */ saw?: string[] }
/** A conversation with the tutor of a course. */
export interface ChatRec { id: string; courseId: string; at: number; messages: ChatMessage[]; deleted?: boolean }
/** What the tutor remembers about the person in one course. The id is that of the course. */
export interface NotesRec { id: string; courseId: string; notes: { id: string; text: string; at: number }[]; /** So that a forgotten note does not come back from another device. */ removed: string[]; off?: boolean; /** How the helper answers in this course. */ mode?: 'direct' | 'guided' | 'socratic' }

export interface BlobRec { id: string; size: number; parts: number; mime: string }

/** Where a picture in AI-written text comes from. "fig:3" means the third entry. */
export interface Source { sha: string; page: number }

export interface Topic { id: string; title: string; summary: string; sources: { fileId: string; from: number; to: number }[]; problems: string[];
  /** What to look up in open sources. */
  look?: string;
  /** Chosen for this topic alone: its length, and what the text should go into. */
  depth?: Depth; wish?: string;
  /** The person added it to the course. It stays when AI or another device changes the topics at the same time. */
  own?: boolean;
  /** The topics it builds on, by their ids, as the person chose them. Missing: they are guessed for the map, see knowledge.ts. */
  needs?: string[];
  /** When the person last changed its name or description. The later change counts on every device. */
  named?: number }
export type Depth = 'short' | 'full' | 'deep'
/** The table of contents that the AI made for a course. */
export interface PlanRec { id: string; courseId: string; topics: Topic[];
  /** Files that were considered. Others are new and still have to find their topic. */
  known?: string[];
  /** Topics that the person deleted or merged. `to` is the topic that took everything in, or empty. They stay gone when another device still has them. */
  removed?: Record<string, { to: string; title: string }>;
  /** When the person last changed the order. */
  sorted?: number; model: string; at: number }
export type SectionKind = 'idea' | 'explanation' | 'formulas' | 'example' | 'mistakes'
export interface LessonRec { id: string; courseId: string; sections: { kind: SectionKind; text: string }[]; cards: { q: string; a: string }[]; images: Source[];
  /** See versions.ts. Missing in records from before there were versions. */
  v?: number
  /** Tips and visuals were considered for it. */
  extras?: boolean;
  /** Open sources that the text cites, in the order of their numbers. */
  web?: { title: string; url: string }[];
  /** Sections that are missing or end in the middle, because the AI stopped. It is asked for them again. */
  missing?: (SectionKind | 'cards')[];
  /** The lecture pages it was written from. */
  from?: string;
  /** How long it was meant to be. Missing in texts from before there was a choice: those are short. */
  depth?: Depth;
  /** Topics that were merged into this text, and the place where the questions of each begin. */
  took?: Record<string, number>;
  /** Notes on what this person got wrong, beside the text, see adapt.ts. */
  adapt?: { text: string; summary: string; model: string; at: number }; model: string; at: number }
/** A problem and its official solution as real text. */
export interface TypesetRec {
  id: string
  courseId: string
  /** The versions of the files this text was made from. */
  sha: string
  solutionSha: string
  text: string
  solution: string
  images: Source[]
  /** The official solution was cut off, so it is asked for again. */
  half?: boolean
  /** The final result of an AI-written practice problem, as a formula of numbers. */
  result?: string
  /** Where the problem was on the sheet. Missing in texts from before this was compared. */
  area?: string
  /** The text differs a lot from what the PDF says, so the original is shown first. */
  doubt: boolean
  model: string
  at: number
}

/** The tasks of one day for a course. There is one record per course, and a new day replaces the old one. */
export interface DailyRec { id: string; courseId: string; day: string; problems: { k: string; why: string }[]; cards: { k: string; why: string }[]; topics: { k: string; why: string }[];
  /** Ticked off by hand: the key of a problem, or `topic ` and the id of a topic. */
  ticked: Record<string, number>;
  /** Put aside for something else. */
  skipped: string[];
  /** When a topic was last looked at again. This stays from day to day. */
  revised: Record<string, number>; at: number }

/** `text` is null where the text of the file still stands. Text and place have a time each, so that a cell can be written on one device and moved on another. */
export interface NotebookCell { text: string | null; at: number;
  /** A cell that the person added. The others are those of the file. */
  added?: 'code' | 'text';
  /** Where it stands: the cells of the file have the places 0, 1, 2, and others lie between them. Only counts with `moved`, the time it was put there or deleted. */
  place?: number; gone?: boolean; moved?: number }
/** What the person changed in a notebook. The id is that of the file, and `sha` the version it belongs to. Cells of the file go by their number, added ones by an id. */
export interface NotebookRec { id: string; courseId: string; sha: string; cells: Record<string, NotebookCell>; at: number }

/** `right` are the numbers of the options (of "true": 0 is true, 1 is false), `answer` the result or the words that count. */
export interface QuizQuestion { type: 'one' | 'many' | 'true' | 'number' | 'word'; q: string; options?: string[]; right?: number[]; answer?: string[]; why: string }
/** One time a quiz was taken. `limit` is in seconds, 0 without a clock. */
export interface QuizTry { id: string; at: number; seconds: number; limit: number; right: number; of: number; wrong: number[] }
export interface QuizRec { id: string; courseId: string; topicId: string; title: string; questions: QuizQuestion[]; tries: QuizTry[]; model: string; at: number; deleted?: boolean; /** Missing in quizzes from before there was a choice. */ level?: Level }

/** A question of a step. `each` says something to whoever chose that option, in the order of the options. */
export type StepQuestion = QuizQuestion & { hint?: string; each?: string[] }
/** One piece to read, and the questions about it. */
export interface Step { title: string; text: string; questions: StepQuestion[] }
/** Optional questions between the steps that connect everything learned so far. */
export interface StepCheckpoint { /** Counts from 0. */ afterStep: number; title?: string; covers?: string[]; questions: StepQuestion[] }
/** One part of a topic to learn step by step. The id is that of the topic and the number of the part. */
export interface StepsRec { id: string; courseId: string; topicId: string; title: string;
  /** From which version of the text it was made. */
  sig: string; steps: Step[]; takeaway: string; images: Source[];
  /** See versions.ts. */
  v?: number;
  /** Missing in lessons without checkpoints. */
  checkpoints?: StepCheckpoint[];
  /** AI solved all questions a second time. */
  checked: boolean; model: string; at: number;
  /** Where the person is. `missed` names questions as "step.question", or "c0.question" in a checkpoint, `skipped` the checkpoints that were skipped, `done` is when the end was reached first. */
  place?: { i: number; missed: string[]; skipped?: number[]; done?: number; at: number } }

/** A link that was saved for later. It belongs to no course. The id names what it leads to, see inbox.ts. */
export interface InboxRec { id: string; url: string; /** Empty until it is known. */ title: string; kind: 'youtube' | 'arxiv' | 'web';
  note?: string; noteAt?: number;
  /** When it was saved, and when it was deleted. The later one counts, so a deleted link can be saved again. */
  at: number; removedAt?: number }

/** How the person changed a figure from the slides. Without `box` and `w` it was set back to how it came. */
export interface Crop { /** Top, left, bottom, right, from 0 to 1000 of the page. */ box?: [number, number, number, number]; /** Its width in percent of the text. */ w?: number; at: number }
/** The changed figures of a course, by their names, see crops.ts. The id is that of the course. */
export interface CropRec { id: string; courseId: string; figures: Record<string, Crop> }

export interface Kinds {
  plan: PlanRec
  lesson: LessonRec
  typeset: TypesetRec
  course: CourseRec
  file: FileRec
  ink: InkRec
  typed: TypedRec
  progress: ProgressRec
  check: CheckRec
  aisolution: AiSolutionRec
  blob: BlobRec
  time: TimeRec
  hint: HintRec
  attempt: AttemptRec
  term: TermRec
  translation: TranslationRec
  chat: ChatRec
  notes: NotesRec
  log: LogRec
  review: ReviewRec
  daily: DailyRec
  notebook: NotebookRec
  quiz: QuizRec
  steps: StepsRec
  inbox: InboxRec
  crop: CropRec
}
export type Kind = keyof Kinds
