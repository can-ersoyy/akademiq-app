/*
 * Tells the writing hand from a finger that wants to move the page. All of it only matters once a pen is in use.
 * Sizes and distances are pixels on the screen, times are milliseconds. Plain arithmetic, so it is easy to test.
 */

export interface Landing { /** From the last place of the pen to the contact. null: the pen was not here yet. */ dx: number | null; dy: number | null; /** How long ago the pen was last seen. */ ago: number }

/** Contacts wider than this are a palm. */
export const PALM = 70
const WITH_PEN = 58, STRICT = 44
/** A finger that wants to move the page starts soon and goes this far. A hand that lies down does not. */
const START = 350
export const TRAVEL = 10
/** Two contacts beside the pen only count as fingers after this way. A resting hand drifts less. */
export const FAR = 24

export const tooWide = (size: number, strict: boolean) => size > (strict ? STRICT : WITH_PEN)

/** Whether a new contact lies where the hand rests that holds the pen, while the pen was just used. */
export function underHand(l: Landing, strict: boolean, hand: 'right' | 'left'): boolean {
  if (l.dx === null || l.dy === null || l.ago > (strict ? 2500 : 1000)) return false
  const side = hand === 'right' ? l.dx : -l.dx
  return side > -40 && side < 420 && l.dy > -30 && l.dy < 420
}
/** A contact that has not set off in time is only resting. */
export const isResting = (age: number, travelled: number) => age > START && travelled < TRAVEL
