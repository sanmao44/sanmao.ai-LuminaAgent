import { useEffect, useRef, useState } from 'react';
import SelectMenu from '@/components/SelectMenu';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import type { MotionBoard } from '@/packages/contracts/figma-psd';
import { drawBoard } from '@/lib/figma-psd/raster';
import s from './workbench.module.css';

export function MotionPreview({ boards, demo, download }: { boards: MotionBoard[]; demo: boolean; download: (ae: boolean) => void }) {
  const [current, select] = useState(0);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = boards[current];
  useEffect(() => {
    if (!canvas.current) return;
    try { drawBoard(canvas.current, active, hidden); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '预览失败。'); }
  }, [active, hidden]);
  function toggle(i: number) {
    setHidden(prev => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });
  }
  function layerRow(index: number) {
    const layer = active.layers[index];
    const off = hidden.has(index);
    const type = layer.text ? (layer.text.preserveAppearance ? '文字 · 保留原稿外观' : '文字 · AE 导入时检查字体') : '';
    return <button type="button" key={index} className={s.layer} title={type ? `${type}：${layer.name}` : layer.name} aria-pressed={!off}
      aria-label={(off ? '显示 ' : '隐藏 ') + layer.name} onClick={() => toggle(index)}>
      <WorkspaceIcon name={off ? 'hidden' : 'preview'} size={16}/>
      <span>{type && <b className={s.type}>{layer.text?.preserveAppearance ? 'T·原' : 'T'}</b>}{layer.name.replace(/^\d+\s+/, '')}</span><small>{layer.bounds.width} × {layer.bounds.height}</small>
    </button>;
  }
  function layerTree() {
    const rows = [];
    for (let i = active.layers.length - 1; i >= 0;) {
      const folder = active.folders?.find(f => f.first + f.count === i + 1);
      if (!folder) { rows.push(layerRow(i--)); continue; }
      rows.push(<details key={active.name + ':' + i} className={s.folder}>
        <summary><WorkspaceIcon name="chevron" size={14}/><WorkspaceIcon name="folder" size={16}/>
          <span>{folder.name}</span><small>{folder.count} 层</small></summary>
        {Array.from({ length: folder.count }, (_, j) => layerRow(i - j))}
      </details>);
      i -= folder.count;
    }
    return rows;
  }
  return <section aria-label="检查分层结果">
    <div className={s.bar}>
      {boards.length === 1 ? <h2>{demo && '示例 · '}{active.name}</h2> :
        <SelectMenu<number> ariaLabel="预览画板" className={s.select} menuClassName={s.menu} value={current}
          onChange={index => { select(index); setHidden(new Set()); }}
          options={boards.map((board, i) => ({ value: i, label: board.name }))}/>}
      <div className={s.actions}>
        <button className={s.secondary} type="button" onClick={() => download(false)}><WorkspaceIcon name="download" size={16}/>{boards.length === 1 ? '分层 PSD' : '全部 PSD'}</button>
        <button className={s.primary} type="button" onClick={() => download(true)}><WorkspaceIcon name="download" size={16}/>{boards.length === 1 ? '下载 AE 动画包' : '全部画板 · AE 动画包'}</button>
      </div>
    </div>
    {error && <p className={s.error} role="alert">{error}</p>}
    <div className={s.viewer}>
      <div className={s.preview}>
        <canvas ref={canvas} aria-label={active.name + ' 图层预览'}/>
        <div className={s.controls}><span>预览 {active.layers.length - hidden.size} / {active.layers.length}</span>
          <button type="button" className={s.link} onClick={() => setHidden(new Set())}>全部显示</button></div>
      </div>
      <aside className={s.layers} aria-label="图层列表，前景在上">
        <div className={s.layerHead}><h2>图层 {active.layers.length}{!!active.folders?.length && ' · ' + active.folders.length + ' 组'}</h2><span>{active.width} × {active.height} px</span></div>
        <div className={s.layerScroll}>{layerTree()}</div>
        <p className={s.hint}>显隐仅用于预览，不影响下载。</p>
      </aside>
    </div>
    {active.warnings.map(w => <p className={s.warning} key={w}><WorkspaceIcon name="warning" size={15}/>{w}</p>)}
    <p className={s.instruction}><strong>导入 AE</strong>　完整解压，选择「文件 → 脚本 → 运行脚本文件」，打开 <code>Import-to-AE.jsx</code>。每板生成 25 fps、10 秒的合成。</p>
    <p className={s.help}>单独下载的 PSD 保留原稿像素。用 AE 脚本导入时，T 代表可尝试转为原生文字，T·原代表优先保留外观。字体缺失、排版偏差或效果复杂时，原层保持可见，可在 [T backup] 副本上改字。</p>
  </section>;
}
