export type Category = 'lecture' | 'exercise' | 'exam' | 'solution' | 'hint' | 'supplement' | 'other'

/** Where a problem starts in a PDF. y is a fraction of the page height, from the top. */
export interface Marker {
  id: string
  label: string
  title: string
  points: number | null
  page: number
  y: number
  /** A boundary that belongs to no problem, such as scratch paper. */
  skip?: boolean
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
  deleted?: boolean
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
  markers: Marker[]
  bands: PageBand[]
  splitByHand?: boolean
  /** Sheet text before the first problem, given to the AI as context. */
  intro?: string
  /** Set on a version that a newer zip replaced. */
  replacedBy?: string
  deleted?: boolean
}

/** Flat [x, y, pressure] triples: x and y in tenths of a page unit, pressure 0-100. */
export interface Stroke {
  id: string
  t: 'pen' | 'marker'
  c: string
  w: number
  p: number[]
}

export interface InkRec {
  id: string
  courseId: string
  strokes: Stroke[]
  removed: string[]
}

export interface ProgressRec {
  id: string
  courseId: string
  status: 'open' | 'started' | 'done'
  pages: number
  at: number
}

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
}

export interface AiSolutionRec {
  id: string
  courseId: string
  text: string
  model: string
  at: number
}

export interface BlobRec { id: string; size: number; parts: number; mime: string }

export interface Kinds {
  course: CourseRec
  file: FileRec
  ink: InkRec
  progress: ProgressRec
  check: CheckRec
  aisolution: AiSolutionRec
  blob: BlobRec
}
export type Kind = keyof Kinds
