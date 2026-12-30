/** Apply only to the caller-visible projection, never to credentials or raw connector data. */
export function connectSearch(query = '') {
  const fold = (value: string) => value.normalize('NFKC').toLowerCase();
  const needle = fold(query.trim());
  const words = needle.split(/\s+/u);
  return (id: string, label: string, detail: string) => {
    if (!needle) return 0;
    if (id === query) return 4;
    if (fold(id) === needle || fold(label) === needle) return 3;
    if (fold(id).startsWith(needle) || fold(label).startsWith(needle)) return 2;
    const text = fold([id, label, detail].join(' '));
    return words.every(word => text.includes(word)) ? 1 : -1;
  };
}
