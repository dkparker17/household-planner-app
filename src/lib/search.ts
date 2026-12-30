export const SEARCHED_LENGTH = 200;
const WORDS = 10;

/** The words to look for, each once. Null when there is nothing to search for, or too much. */
export function searchWords(text: string): string[] | null {
  if (text.length > SEARCHED_LENGTH || text.includes("\0")) return null;
  const words = [...new Set(text.toLowerCase().split(/\s+/).filter(Boolean))];
  return words.length > 0 && words.length <= WORDS ? words : null;
}
