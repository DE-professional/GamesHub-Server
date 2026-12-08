// Text the Unity client can draw. Its fonts (Rubik, Noto Sans, Noto Sans Symbols) cover Latin, Greek
// and Cyrillic plus common symbols, but no other script, no color emoji and no fullwidth forms; those
// show as boxes. CJK fonts would add 5–10 MB per language to the WebGL download, so the server skips
// such games instead (decision 63). No imports, so the rules can be unit-tested on their own.

const DRAWABLE_LETTER = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;
const LETTER = /\p{L}/gu;
const FULLWIDTH_OR_HALFWIDTH = /[\u{FF00}-\u{FFEF}]/u;
// Characters drawn as color emoji: those shown as emoji by default (🎮, flags), and any character
// followed by the emoji variation selector U+FE0F (♥️). Not \p{Extended_Pictographic}: that also
// matches ★ ♥ ✓ ™, which render as text by default and which the client's fonts cover.
const EMOJI = /\p{Emoji_Presentation}|\u{FE0F}/u;

// Share of a description's letters that must be drawable: room for a few quoted foreign words.
export const MIN_DRAWABLE_DESCRIPTION_SHARE = 0.95;

// Every letter is Latin, Greek or Cyrillic, with no fullwidth/halfwidth forms and no emoji.
// Digits, punctuation and other symbols are allowed: the fonts cover the common ones.
export function nameIsDrawable(name: string): boolean {
    if (FULLWIDTH_OR_HALFWIDTH.test(name) || EMOJI.test(name)) return false;
    return (name.match(LETTER) ?? []).every((letter) => DRAWABLE_LETTER.test(letter));
}

// At least MIN_DRAWABLE_DESCRIPTION_SHARE of the letters (only letters are counted) are Latin,
// Greek or Cyrillic. A description without letters passes.
export function descriptionIsDrawable(text: string): boolean {
    const letters = text.match(LETTER) ?? [];
    if (letters.length === 0) return true;
    const drawable = letters.filter((letter) => DRAWABLE_LETTER.test(letter)).length;
    return drawable / letters.length >= MIN_DRAWABLE_DESCRIPTION_SHARE;
}
