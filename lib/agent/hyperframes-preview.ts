/** Package the trusted composition and its pinned local dependencies for file:// and the chat sandbox. */
export function hyperframesPreviewHtml(entry: string, gsap: string, runtime: string, voices: ReadonlyMap<string, Buffer>) {
  if (!entry.includes('<script src="./gsap.min.js"></script>') || !entry.includes('</body>')
    || /<\/script\b/i.test(gsap) || /<\/script\b/i.test(runtime)) throw new Error('Invalid local preview resources');

  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; media-src data: blob:; connect-src data: blob:; worker-src blob:; base-uri \'none\'; form-action \'none\'">';
  const source = entry.replace('<head>', `<head>${csp}<script>window.__timelines ||= {};</script>`)
    .replace('<script src="./gsap.min.js"></script>', () => `<script>${gsap}</script>`)
    .replace(/(<audio\b[^>]*\bsrc=")(voice-\d+\.wav)(")/g, (_attribute, start: string, file: string, end: string) => {
      const bytes = voices.get(file);
      if (!bytes?.length) throw new Error('Missing local narration');
      return `${start}data:audio/wav;base64,${bytes.toString('base64')}${end}`;
    });
  return source.replace('</body>', () => `<style>
html,body{width:100%;height:100%;background:#101218}
#sanmao-preview-controls{position:fixed;inset:auto 0 0;z-index:2147483647;display:flex;align-items:center;gap:12px;padding:8px 12px;color:#f5f6fa;background:#18202a;font:14px system-ui,sans-serif}
#sanmao-preview-controls button{min-width:52px;padding:6px;border:1px solid #8795a6;border-radius:4px;color:inherit;background:#253241;cursor:pointer}
#sanmao-preview-controls input{flex:1;min-width:0}#sanmao-preview-controls output{white-space:nowrap}
</style>
<div id="sanmao-preview-controls" aria-label="短片预览控件"><button type="button" disabled>播放</button><input type="range" min="0" max="0" step="0.01" value="0" aria-label="播放进度" disabled><output aria-label="当前时间"></output></div>
<script>${runtime}</script><script>
window.addEventListener('load', () => {
  const film = document.querySelector('[data-composition-id]');
  const controls = document.getElementById('sanmao-preview-controls');
  const button = controls.querySelector('button');
  const seek = controls.querySelector('input');
  const time = controls.querySelector('output');
  const player = window.__player;
  if (!film || !window.__playerReady || !player || !(player.getDuration() > 0)) { time.textContent = '预览未能加载'; return; }
  const width = Number(film.dataset.width), height = Number(film.dataset.height);
  const fit = () => {
    const available = Math.max(1, innerHeight - controls.offsetHeight);
    const scale = Math.min(innerWidth / width, available / height);
    Object.assign(film.style, { position:'fixed', inset:'auto', left:(innerWidth-width*scale)/2+'px', top:(available-height*scale)/2+'px', width:width+'px', height:height+'px', transformOrigin:'top left', transform:'scale('+scale+')' });
  };
  const duration = player.getDuration();
  button.disabled = seek.disabled = false;
  seek.max = String(duration);
  button.addEventListener('click', () => { if (player.isPlaying()) player.pause(); else player.play(); });
  seek.addEventListener('input', () => { player.seek(Number(seek.value)); });
  window.addEventListener('resize', fit);
  fit();
  const update = () => {
    const current = player.getTime();
    seek.value = String(current);
    time.textContent = current.toFixed(1) + ' / ' + duration.toFixed(1) + ' 秒';
    button.textContent = player.isPlaying() ? '暂停' : '播放';
    requestAnimationFrame(update);
  };
  player.seek(0);
  update();
}, { once:true });
</script></body>`);
}
