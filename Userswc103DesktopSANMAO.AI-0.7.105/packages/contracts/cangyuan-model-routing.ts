export type CangyuanRoutedModelName = {
  publicModel: string;
  sourceId?: string;
};

const SOURCE_SUFFIX = /@ID(\d+)$/i;

/** Parse the optional Cangyuan request-level source selector without changing the model sent upstream. */
export function parseCangyuanRoutedModelName(model: string): CangyuanRoutedModelName {
  const value = String(model || '').trim();
  const match = SOURCE_SUFFIX.exec(value);
  if (!match) return { publicModel: value };
  return {
    publicModel: value.slice(0, match.index),
    sourceId: match[1],
  };
}
