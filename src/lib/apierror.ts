/** What an AI or the server said instead of an answer. */
export class ApiError extends Error { constructor(message: string, public status: number, public retryAt = 0, /** More about "busy": rest, slow. */ public why = '') { super(message) } }
