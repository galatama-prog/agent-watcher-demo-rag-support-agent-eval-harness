// Tokenisation shared by indexing, retrieval, and coverage checks.

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "else", "when", "at",
  "by", "for", "with", "about", "against", "between", "into", "through",
  "during", "before", "after", "above", "below", "to", "from", "up",
  "down", "in", "out", "on", "off", "over", "under", "again", "further",
  "once", "here", "there", "all", "any", "both", "each", "few", "more",
  "most", "other", "some", "such", "no", "nor", "not", "only", "own",
  "same", "so", "than", "too", "very", "can", "will", "just", "should",
  "now", "i", "me", "my", "we", "our", "you", "your", "he", "she", "it",
  "its", "they", "them", "their", "this", "that", "these", "those", "am",
  "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "having", "do", "does", "did", "doing", "would", "could", "shall",
  "may", "might", "must", "how", "what", "why", "who", "whom", "which",
  "where", "while", "of", "as", "per", "via",
]);

/** Light suffix stemming so "rotating"/"rotate", "codes"/"code" match. */
export function stem(token: string): string {
  if (!/^[a-z]+$/.test(token) || token.length < 5) return token;
  let t = token;
  if (t.endsWith("ing") && t.length > 6) t = t.slice(0, -3);
  else if (t.endsWith("ed") && t.length > 5) t = t.slice(0, -2);
  else if (t.endsWith("es") && t.length > 5) t = t.slice(0, -2);
  else if (t.endsWith("s") && !t.endsWith("ss") && t.length > 4) t = t.slice(0, -1);
  if (t.endsWith("e") && t.length > 5) t = t.slice(0, -1);
  return t;
}

/** Lowercase alphanumeric tokens, stopwords removed, lightly stemmed. Keeps numbers. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0 && !STOPWORDS.has(t))
    .map(stem);
}

/** Unique content terms of a text, order preserved. */
export function uniqueTerms(text: string): string[] {
  return [...new Set(tokenize(text))];
}
