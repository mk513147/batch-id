import { TRANSPARENT, WHITE } from '@batch-id/contracts';
import type { CSSProperties } from 'react';

export const BLUE = '#3f7fd6';
export const RED = '#c62828';

/** Offered everywhere, next to a colour of the user's own. Null: the original background. */
export const BACKGROUNDS = [null, WHITE, BLUE, RED, TRANSPARENT];
export const isOwnColour = (colour: string | null): colour is string => colour !== null && !BACKGROUNDS.includes(colour);
/** What the colour field starts with. */
export const FIRST_OWN_COLOUR = '#dbe7f5';

const NAMES: Record<string, string> = { [WHITE]: 'White', [BLUE]: 'Blue', [RED]: 'Red', [TRANSPARENT]: 'Transparent' };
export const backgroundName = (colour: string | null) => (colour === null ? 'Original' : (NAMES[colour] ?? 'Own colour'));

/** Transparent areas are shown as a grey chequerboard, as in other programs. */
export const backgroundStyle = (colour: string): CSSProperties =>
  colour === TRANSPARENT
    ? { background: 'repeating-conic-gradient(#d5d8de 0% 25%, #ffffff 0% 50%) 0 0 / 16px 16px' }
    : { backgroundColor: colour };
