import { resolveCanvasImageIntent } from './image-intent-application';

export function resolveCanvasImageRequestIntent(input: {
  requestedMode: 'auto';
  imageReferenceCount: number;
  hasMask: boolean;
}) {
  return resolveCanvasImageIntent(input);
}
