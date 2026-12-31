type Primitive = { localName: string; input?: string | null; input2?: string | null; result?: string | null; operator?: string | null; values?: string | null };

type Flow = ReadonlySet<number>;

function hardAlphaMatrix(primitive: Primitive) {
  if (primitive.localName !== 'feColorMatrix' || primitive.input !== 'SourceAlpha') return false;
  const values = primitive.values?.trim().split(/[\s,]+/).map(Number);
  return values?.length === 20 && values.every(Number.isFinite) && values[18] >= 127 && values[19] === 0;
}

/** Only Figma's named outer-shadow morphology feeding a visible hard-alpha `out` composite. */
export function figmaDropShadowAlphaRepairs(primitives: readonly Primitive[]) {
  const alpha: Flow = new Set();
  const source: Flow = new Set();
  const names = new Map<string, Flow>([['SourceAlpha', alpha], ['SourceGraphic', source]]);
  const incoming: { first: Flow; second?: Flow }[] = [];
  const hardAlpha = new Set<number>();
  let previous = source;
  for (let index = 0; index < primitives.length; index++) {
    const primitive = primitives[index];
    const first = primitive.input ? names.get(primitive.input) || new Set<number>() : previous;
    const second = primitive.input2 ? names.get(primitive.input2) || new Set<number>() : undefined;
    incoming.push({ first, second });
    const output = new Set([...first, ...(second || []), index]);
    if (primitive.result) names.set(primitive.result, output);
    if (hardAlphaMatrix(primitive)) hardAlpha.add(index);
    previous = output;
  }
  const repairs = new Map<number, string>();
  for (let index = 0; index < primitives.length; index++) {
    const morphology = primitives[index];
    if (morphology.localName !== 'feMorphology' || morphology.input !== 'SourceAlpha' || !/^effect\d+_dropShadow(?:_.+)?$/.test(morphology.result || '')) continue;
    for (let blur = index + 1; blur < primitives.length; blur++) {
      if (primitives[blur].localName !== 'feGaussianBlur' || !incoming[blur].first.has(index)) continue;
      for (let composite = blur + 1; composite < primitives.length; composite++) {
        if (primitives[composite].localName !== 'feComposite' || primitives[composite].operator !== 'out' ||
          !incoming[composite].first.has(blur) || ![...hardAlpha].some(key => incoming[composite].second?.has(key))) continue;
        for (let blend = composite + 1; blend < primitives.length; blend++) {
          if (primitives[blend].localName === 'feBlend' && (incoming[blend].first.has(composite) || incoming[blend].second?.has(composite))) {
            repairs.set(index, 'hardAlpha');
            break;
          }
        }
        break;
      }
      break;
    }
  }
  return repairs;
}
