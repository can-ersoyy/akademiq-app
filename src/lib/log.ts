/** Stand-in until the real log is merged: the builder of sync owns this file and its content wins. */
export function note(courseId: string, key: string, e: 'see' | 'sec' | 'help', v?: number): void { void [courseId, key, e, v] }
