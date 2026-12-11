import type { VideoComposition } from '@/packages/contracts/video-composition';
import { videoDimensionsFor, type VideoResolution } from '@/packages/contracts/video-composition';

type Layer = VideoComposition['scenes'][number]['layers'][number];
export type VideoNarration = { file: string; seconds: number };

const htmlText = (text: string) => text.replace(/[&<>]/g, (char) => char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;');
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (char) => ({
  '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029',
})[char]!);

function visual(layer: Layer) {
  switch (layer.kind) {
    case 'rect': return '<div class="shape rect"></div>';
    case 'ellipse': return '<div class="shape ellipse"></div>';
    case 'text': return `<div class="text">${htmlText(layer.text || '')}</div>`;
    case 'path': return `<svg class="shape" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${layer.path}" fill="currentColor"/></svg>`;
  }
}

export function hyperframesCompositionHtml(composition: VideoComposition, narration: ReadonlyMap<number, VideoNarration>, resolution: VideoResolution = '720p') {
  const [width, height] = videoDimensionsFor(composition.aspect, resolution);
  const clips: string[] = [];
  const initial: string[] = [];
  const tweens: string[] = [];
  let start = 0;
  for (const [index, scene] of composition.scenes.entries()) {
    const layers = scene.layers.map((layer, layerIndex) => {
      const id = `piece-${index}-${layerIndex}`;
      if (layer.sequence) {
        const { values, seconds } = layer.sequence;
        values.forEach((value, valueIndex) => {
          const at = start + seconds * valueIndex / values.length;
          tweens.push(`tl.call(()=>{document.querySelector('#${id} .text').textContent=${scriptJson(value)}},[],${at});`);
        });
      }
      if (layer.motion) {
        const { delay, seconds, type, x, y } = layer.motion;
        const motion: Record<typeof type, { from: object; to: object; ease: string }> = {
          rise: { from: { y: height * .08, opacity: 0 }, to: { y: 0, opacity: 1 }, ease: 'back.out(1.4)' },
          fold: { from: { rotateX: -82, opacity: 0, transformPerspective: 700 }, to: { rotateX: 0, opacity: 1 }, ease: 'back.out(1.6)' },
          fade: { from: { opacity: 0 }, to: { opacity: 1 }, ease: 'sine.inOut' },
          move: { from: { x: 0, y: 0 }, to: { x: (x ?? 8) * width / 100, y: (y ?? 0) * height / 100 }, ease: 'sine.inOut' },
          sway: { from: { rotation: 0 }, to: { rotation: x ?? 9, yoyo: true, repeat: 1 }, ease: 'sine.inOut' },
          zoom: { from: { scale: 1 }, to: { scale: 1.12 }, ease: 'sine.inOut' },
        };
        const { from, to, ease } = motion[type];
        initial.push(`gsap.set('#${id}',${JSON.stringify(from)});`);
        tweens.push(`tl.to('#${id}',${JSON.stringify({ ...to, ease, duration: type === 'sway' ? seconds / 2 : seconds })},${start + delay});`);
      }
      const glow = layer.glow ? `;filter:drop-shadow(0 0 ${(layer.glow * Math.min(width, height) / 400).toFixed(2)}px ${layer.color})` : '';
      const style = `left:${layer.x}%;top:${layer.y}%;width:${layer.width}%;height:${layer.height}%;color:${layer.color};opacity:${layer.opacity ?? 1};transform:rotate(${layer.rotation ?? 0}deg);font-size:${(layer.size ?? 6) * Math.min(width, height) / 100}px${glow}`;
      return `<div class="layer" style="${style}"><div class="piece" id="${id}">${visual(layer)}</div></div>`;
    });
    const timing = `data-start="${start}" data-duration="${scene.seconds}"`;
    clips.push(`<section id="scene-${index}" class="clip scene" ${timing} data-track-index="0" style="background:linear-gradient(164deg,${scene.background[0]},${scene.background[1]})">${layers.join('')}</section>`);
    const voice = narration.get(index);
    if (voice) clips.push(`<audio id="voice-${index}" ${`data-start="${start}" data-duration="${voice.seconds}"`} data-track-index="1" src="${voice.file}"></audio>`);
    if (composition.subtitles && scene.line) {
      const seconds = voice ? Math.min(voice.seconds + .25, scene.seconds) : scene.seconds;
      clips.push(`<div id="caption-${index}" class="clip caption" data-start="${start}" data-duration="${seconds}" data-track-index="2"><span>${htmlText(scene.line)}</span></div>`);
    }
    start += scene.seconds;
  }
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}
#sanmao-video,.scene{position:absolute;inset:0;overflow:hidden}
.layer{position:absolute;transform-origin:50% 95%}.piece,.shape{width:100%;height:100%;transform-origin:50% 100%}
.rect,.ellipse{background:currentColor}.rect{border-radius:4%}.ellipse{border-radius:50%}
svg{display:block;overflow:visible}.text{font:700 1em/1.12 sans-serif;overflow-wrap:anywhere}
.paper .shape{filter:drop-shadow(0px 1px 0px #fff8df) drop-shadow(3px 6px 4px #332b4560)}
.paper .scene:after{content:"";position:absolute;inset:0;pointer-events:none;opacity:.42;background:repeating-linear-gradient(117deg,#fff3 0 1px,transparent 1px 5px),repeating-linear-gradient(24deg,#1f203619 0 1px,transparent 1px 7px);mix-blend-mode:soft-light}
.caption{position:absolute;z-index:2;left:10%;right:10%;bottom:18%;text-align:center;font:600 ${Math.round(Math.min(width, height) * .044)}px/1.4 sans-serif;color:#fff;overflow-wrap:anywhere}
.caption span{box-decoration-break:clone;-webkit-box-decoration-break:clone;background:#0c1024;padding:.2em .55em;border-radius:.35em}
</style></head><body><main id="sanmao-video" class="${composition.treatment}" data-composition-id="sanmao-video" data-start="0" data-duration="${start}" data-width="${width}" data-height="${height}">
${clips.join('\n')}
</main><script src="./gsap.min.js"></script><script>
window.__timelines ||= {};
${initial.join('\n')}
const tl = gsap.timeline({paused:true});
${tweens.join('\n')}
window.__timelines['sanmao-video'] = tl;
</script></body></html>`;
}
