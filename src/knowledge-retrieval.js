export function createRetrievalContext({ query, results, maxCharacters = 12_000 }) {
  if (typeof query !== 'string' || query.trim().length === 0) {
    throw new TypeError('query must be a non-empty string');
  }
  if (!Number.isInteger(maxCharacters) || maxCharacters <= 0) {
    throw new TypeError('maxCharacters must be a positive integer');
  }

  const passages = [];
  let context = '';
  for (const result of results) {
    const document = result.document;
    const prefix = context.length === 0 ? '' : '\n\n';
    const heading = `[${document.documentId}@${document.version}]\n`;
    const available = maxCharacters - context.length - prefix.length;
    if (available <= 0) {
      break;
    }
    const text = `${heading}${document.title}\n${document.content}`;
    const excerpt = text.slice(0, available);
    context += `${prefix}${excerpt}`;
    passages.push({
      documentId: document.documentId,
      version: document.version,
      score: result.score,
      text: excerpt
    });
  }

  return { query, context, passages };
}
