'use client';

import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import SelectMenu, { type SelectMenuOption } from '@/components/SelectMenu';
import controls from './controls.module.css';
import { PS2AE_RULE_LIMIT, type Ps2AeLayer, type Ps2AeMove, type Ps2AePreview, type Ps2AeRule } from '@/packages/contracts/ps2ae-motion';
import { canMoveLayer, comparePs2AeLayers, filterPs2AeLayers, handoffTip, inspectionTags, layerActionLabels,
  layerAtPoint, ruleLabels, ruleProblem, trialOffset } from '@/lib/ps2ae/layer-inspection';
import styles from './inspection.module.css';

type Selection = {
  preview: Ps2AePreview;
  selected?: Ps2AeLayer;
  onPick: (id: number) => void;
  busy: boolean;
};

export function Artwork({ preview, selected, onPick, busy, onMove, move, baseline, onPin }: Selection & {
  onMove: (move: Ps2AeMove) => void;
  move?: Ps2AeMove;
  baseline?: Ps2AePreview;
  onPin: (item?: Ps2AePreview) => void;
}) {
  const [mode, setMode] = useState<'source' | 'moved' | 'impact' | 'before' | 'diff'>(move ? 'moved' : 'source');
  const [dx, setDx] = useState(String(Math.max(1, Math.round(preview.width * .08))));
  const [dy, setDy] = useState('0');
  const [zoom, setZoom] = useState(1);
  const [trial, setTrial] = useState(!!move);
  const [offsetDraft, setOffsetDraft] = useState(false);
  const [scope, setScope] = useState<{ id: number; stack: boolean; mask?: 'move' | 'content' }>();
  const drag = useRef<{ pointer: number; x: number; y: number; scale: number; dx: string; dy: string; draft: boolean } | null>(null);
  const dragged = useRef(false);
  const prior = useRef<{ x: number; y: number; id: number } | null>(null);
  const { width, height } = preview;
  useEffect(() => {
    setMode(move && move.id === selected?.id ? 'moved' : 'source');
    setOffsetDraft(false);
  }, [move, selected?.id]);
  const hasTrial = trial && !!preview.movedImage && !!move && move.id === selected?.id;
  const moved = mode === 'moved' && hasTrial;
  const impact = mode === 'impact' && hasTrial;
  const before = !!baseline && mode === 'before';
  const difference = !!baseline && mode === 'diff' && width === baseline.width && height === baseline.height;
  const canMove = !!selected && canMoveLayer(selected);
  const canHide = selected && !selected.hidden && !['board', 'page', 'boundary'].includes(selected.action);
  const clipBase = selected?.clipBase ? preview.layers.find(l => l.id === selected.clipBase) : undefined;
  const clipMembers = useMemo(() => selected?.clipBase ? preview.layers.filter(l => l.clipBase === selected.clipBase && !l.hidden) : [], [preview, selected]);
  const stack = trial && !!clipBase && !!selected && (scope?.id === selected.id ? scope.stack : !selected.clip);
  const hasMask = canHide && selected.pixelMask && selected.maskDisabled === false;
  const mask = trial && hasMask && scope?.id === selected.id ? scope.mask : undefined;
  const hiddenProof = moved && !!move?.hide;
  const proofLabel = move?.hide ? '隐藏后' : move?.mask === 'disable' ? '停用蒙版后'
    : move?.mask === 'move' ? '只移蒙版后' : move?.mask === 'content' ? '只移画面后' : '试移后';
  const focus = ((moved || impact) ? move?.stack : stack) && clipBase ? clipBase : selected;
  const validDelta = [dx, dy].every(v => v.trim() && Number.isInteger(Number(v)) && Math.abs(Number(v)) <= 30000)
    && !!(Number(dx) || Number(dy));
  const [x1, y1, x2, y2] = focus?.bounds ?? [0, 0, 0, 0];
  const interactive = !busy && !moved && !before && !difference && !impact;
  const draft = trial && !mask && canMove && interactive && validDelta && offsetDraft;
  const outside = x2 + Number(dx) <= 0 || x1 + Number(dx) >= width || y2 + Number(dy) <= 0 || y1 + Number(dy) >= height;
  function startDrag(event: PointerEvent<SVGSVGElement>) {
    dragged.current = false;
    if (!trial || !interactive || !canMove || event.button !== 0 || !event.isPrimary || event.pointerType === 'touch') return;
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix || !matrix.a) return;
    const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (pt.x < x1 || pt.x >= x2 || pt.y < y1 || pt.y >= y2) return;
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, scale: matrix.a, dx, dy, draft: offsetDraft };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function updateDrag(event: PointerEvent<SVGSVGElement>) {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId || !interactive) return;
    const x = event.clientX - start.x, y = event.clientY - start.y;
    if (!dragged.current && Math.hypot(x, y) < 4) return;
    dragged.current = true;
    const delta = trialOffset(x / start.scale, y / start.scale, event.shiftKey);
    setDx(String(delta.x)); setDy(String(delta.y)); setOffsetDraft(true);
  }
  function cancelDrag() {
    const start = drag.current;
    if (!start) return;
    setDx(start.dx); setDy(start.dy); setOffsetDraft(start.draft);
    drag.current = null;
  }
  function pick(event: MouseEvent<SVGSVGElement>) {
    if (!interactive || dragged.current) return;
    const screen = event.currentTarget.getScreenCTM();
    if (!screen) return;
    const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(screen.inverse());
    const last = prior.current;
    const same = last && Math.hypot(last.x - event.clientX, last.y - event.clientY) < 5;
    const hit = layerAtPoint(preview.layers, pt.x, pt.y, same ? last.id : undefined);
    if (hit) {
      prior.current = { id: hit.id, x: event.clientX, y: event.clientY };
      onPick(hit.id);
    }
  }
  const viewW = width / zoom, viewH = height / zoom;
  const ox = moved && move ? move.x : 0, oy = moved && move ? move.y : 0;
  // Keep the camera still when comparing the proof to the original.
  const left = Math.min(width - viewW, Math.max(0, (selected ? (x1 + x2) / 2 : width / 2) - viewW / 2));
  const top = Math.min(height - viewH, Math.max(0, (selected ? (y1 + y2) / 2 : height / 2) - viewH / 2));
  return <div className={styles.art}>
    <div className={styles.bar}>
      <span className={styles.views} role="group" aria-label="原稿画面">
        <button type="button" aria-pressed={!moved && !before && !difference && !impact} onClick={() => setMode('source')}>原稿</button>
        {hasTrial && <>
          <button type="button" aria-pressed={moved} onClick={() => setMode('moved')}>{proofLabel}</button>
          <button type="button" aria-pressed={impact} onClick={() => setMode('impact')}>影响范围</button>
        </>}
        {baseline && baseline !== preview && <>
          <button type="button" aria-pressed={before} onClick={() => setMode('before')}>上版</button>
          {width === baseline.width && height === baseline.height && <button type="button" aria-pressed={difference} onClick={() => setMode('diff')}>差值</button>}
        </>}
      </span>
      <div className={styles.zoom}>
        <button type="button" aria-label="缩小" disabled={zoom === 1} onClick={() => setZoom(zoom / 2)}><WorkspaceIcon name="minus" size={14}/></button>
        <button type="button" aria-label="恢复全图" onClick={() => setZoom(1)}>{zoom === 1 ? '全图' : zoom + '×'}</button>
        <button type="button" aria-label="放大所选区域" disabled={zoom >= 8} onClick={() => setZoom(zoom * 2)}><WorkspaceIcon name="plus" size={14}/></button>
      </div>
    </div>
    <div className={styles.canvas}>
      <svg viewBox={[left, top, viewW, viewH].join(' ')} onClick={pick} role="img" aria-label={impact ? proofLabel + '与原稿的差值' : moved ? 'Photoshop 副本' + proofLabel : before ? '上版画面' : difference ? '两版原稿画面差值' : '原稿，可点选图层'}
        onPointerDown={startDrag} onPointerMove={updateDrag} onPointerCancel={cancelDrag}
        onPointerUp={e => { if (drag.current?.pointer === e.pointerId) { updateDrag(e); drag.current = null; } }}
        onLostPointerCapture={cancelDrag} data-interactive={interactive} style={{ isolation: 'isolate' }}>
        {(difference || impact) && <rect width={width} height={height} fill="#808080" />}
        <image href={before ? baseline.image : moved ? preview.movedImage : preview.image} width={width} height={height} preserveAspectRatio={before ? 'xMidYMid meet' : 'none'}/>
        {(difference || impact) && <g style={{ mixBlendMode: 'difference' }}>
          <rect width={width} height={height} fill="#808080" />
          <image href={impact ? preview.movedImage : baseline?.image} width={width} height={height} preserveAspectRatio="none" />
        </g>}
        {selected && !before && !difference && !impact && !hiddenProof && !(moved && move?.mask) && x2 > x1 && y2 > y1 && <g fill="none">
          <rect x={x1 + ox} y={y1 + oy} width={x2 - x1} height={y2 - y1} stroke="#181529" strokeOpacity=".7" vectorEffect="non-scaling-stroke" strokeWidth="3" />
          <rect x={x1 + ox} y={y1 + oy} width={x2 - x1} height={y2 - y1} stroke="#c4b6ff" vectorEffect="non-scaling-stroke" strokeWidth="1.5" strokeDasharray={selected.hidden ? '5 4' : undefined} />
          {trial && canMove && interactive && <rect x={x1} y={y1} width={x2-x1} height={y2-y1} fill="transparent" cursor="move" />}
          {draft && <rect x={x1 + Number(dx)} y={y1 + Number(dy)} width={x2 - x1} height={y2 - y1}
            fill="#563fc825" stroke="#7657ff" strokeDasharray="5 3" vectorEffect="non-scaling-stroke" strokeWidth="2" pointerEvents="none" />}
        </g>}
      </svg>
    </div>
    <div className={styles.caption}>
      <span>{impact ? proofLabel + '与原稿对照 · 亮处变化较大，黑色接近不变' :
        before ? baseline.name : difference ? '预览差值 · 仅供目视核对' : moved ? (move?.stack ? '整套剪贴 · ' : '') +
          (hiddenProof ? '仅在副本隐藏 · 请检查露出的底图' : move?.mask === 'disable' ? '仅在副本停用蒙版 · 检查原图有无缺口' :
            (move?.mask === 'move' ? '只移蒙版 ' : move?.mask === 'content' ? '只移画面 ' : '试移 ') + ox + ' / ' + oy + ' px · 未写入成品')
        : trial && mask && offsetDraft ? '点试移查看 Photoshop 计算的真实边缘' : draft ? (outside ? '已移出画布 · 可检查被遮挡区域' : '虚线为目标位置 · 点试移查看真实画面')
        : trial && canMove ? <><span className={styles.dragHint}>拖动选框设定位移，按住 Shift 锁定方向</span>
          <span className={styles.touchHint}>输入 X、Y 位移后试移图层</span></> : '点击选择部件，重复点击切换重叠图层'}</span>
      <span>{width} × {height} px</span>
    </div>
    <div className={styles.selection}>
      {selected && <b>{selected.name}</b>}
      {!!selected?.parent && <button type="button" disabled={busy} onClick={() => onPick(selected.parent)}>选上级组</button>}
      <button type="button" disabled={busy} aria-expanded={trial} onClick={() => {
        setTrial(!trial); setMode('source'); setOffsetDraft(false);
      }}>试移与对比<WorkspaceIcon name="chevron" size={14}/></button>
    </div>
    {trial && <div className={styles.inspector}>
      {canHide && <div className={styles.selection}>
        <button type="button" disabled={busy} onClick={() => onMove({ id: selected.id, x: 0, y: 0, hide: true, ...(stack && { stack: true as const }) })}>
          <WorkspaceIcon name="hidden" size={14}/>临时隐藏</button>
      </div>}
      {selected && clipBase && canHide && <div className={styles.clip}>
        <label><input type="checkbox" checked={stack} disabled={busy} onChange={e => {
          setScope({ id: selected.id, stack: e.target.checked }); setMode('source'); setOffsetDraft(false);
        }}/>连同剪贴组</label>
        {clipBase.id !== selected.id ? <button type="button" disabled={busy} onClick={() => onPick(clipBase.id)}>选基底 · {clipBase.name}</button>
          : <span>基底隐藏时，上方剪贴层也不可见</span>}
        {stack && <span title={clipMembers.map(l => l.name).join('、')}>共 {clipMembers.length} 层{selected.parent ? ' · 整体入场请选上级组' : ''}</span>}
      </div>}
      {selected && hasMask && <div className={styles.clip}>
        {canMove && <span className={styles.views} role="group" aria-label="试移对象">
          {([['layer','图层'], ['move','只移蒙版'], ['content','只移画面']] as const).map(([key,label]) =>
            <button type="button" key={key} disabled={busy} aria-pressed={key === (mask ?? 'layer')} onClick={() => {
              setScope({id:selected.id, stack:false, mask:key === 'layer' ? undefined : key});
              setMode('source'); setOffsetDraft(false);
            }}>{label}</button>)}
        </span>}
        <button type="button" disabled={busy} title="只在临时副本上停用蒙版"
          onClick={() => onMove({ id:selected.id, x:0, y:0, mask:'disable' })}>查看原图</button>
      </div>}
      {canMove ? <form className={styles.move} onSubmit={e => {
        e.preventDefault();
        if (!busy && validDelta && selected) onMove({ id: selected.id, x: Number(dx), y: Number(dy), ...(mask ? { mask } : stack && { stack: true as const }) });
      }}>
        <label>X <input type="number" required min="-30000" max="30000" aria-label="水平位移" disabled={busy}
          value={dx} onFocus={e => e.target.select()} onChange={e => { setDx(e.target.value); setMode('source'); setOffsetDraft(true); }} /></label>
        <label>Y <input type="number" required min="-30000" max="30000" aria-label="垂直位移" disabled={busy}
          value={dy} onFocus={e => e.target.select()} onChange={e => { setDy(e.target.value); setMode('source'); setOffsetDraft(true); }} /></label>
        <span>px</span>
        <button type="submit" disabled={busy || !validDelta}><WorkspaceIcon name="preview" size={16} />{mask === 'move' ? '试移蒙版' : mask === 'content' ? '试移画面' : '试移图层'}</button>
      </form> : <span>{selected?.hidden ? '该图层处于隐藏状态，可在右侧保护原结构。' : selected?.kind === 2 ?
        '临时隐藏调整层，对照调色前后的影响范围。' : '选中可见图层或组，可在原稿临时副本上试移。'}</span>}
      <div className={styles.pin}>
        <button type="button" disabled={busy} onClick={() => { setMode('source'); onPin(baseline ? undefined : preview); }}>
          <WorkspaceIcon name="history" size={14} />{baseline ? '取消基准' : '设为改稿对比基准'}
        </button>
        <span>{baseline ? '基准稿 · ' + baseline.name : '试移不写入成品'}</span>
      </div>
    </div>}
  </div>;
}

type LayerFilter = { query: string; type: string };

export function LayerList({ preview, selected, onPick, rules, onRules, stale, onRefresh, busy, baseline, keepHidden,
  filter, onFilter, separable }: Selection & {
  filter: LayerFilter;
  onFilter: (filter: LayerFilter) => void;
  separable: number;
  rules: Ps2AeRule[];
  onRules: (next: Ps2AeRule[]) => void;
  stale: boolean;
  keepHidden: boolean;
  onRefresh: () => void;
  baseline?: Ps2AePreview;
}) {
  const { query, type } = filter;
  const [notice, setNotice] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const delta = useMemo(() => baseline && baseline !== preview ? comparePs2AeLayers(baseline, preview) : undefined, [preview, baseline]);
  const found = useMemo(() => filterPs2AeLayers(preview.layers, query, type)
    .filter(layer => type !== 'changes' || !delta || delta.changed.has(layer.id)), [preview, query, type, delta]);
  const tip = selected && handoffTip(selected, stale);
  const selection = rules.find(r => r.id === selected?.id);
  const canEdit = selected && !['page', 'board', 'boundary', 'unknown'].includes(selected.action);
  const conflict = selected && selection && ruleProblem(preview.layers, rules.filter(r => r !== selection), selected, selection.action, keepHidden);
  const unmet = !stale && ((selection?.action === 'ungroup' && selected?.action !== 'unwrap') ||
    (selection?.action === 'composite' && selected?.action !== 'bake') ||
    (selection?.action === 'matte' && selected?.action !== 'matte'));
  useEffect(() => {
    const container = list.current;
    const row = container?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (container && row) {
      const rect = row.getBoundingClientRect(), box = container.getBoundingClientRect();
      if (rect.top < box.top || rect.bottom > box.bottom) container.scrollTop += rect.top - box.top - 48;
    }
    setNotice('');
  }, [selected?.id, found]);
  useEffect(() => {
    if ((!separable && type === 'matte') || (!delta && type === 'changes')) onFilter({ query, type: 'all' });
  }, [separable, delta, type, query, onFilter]);
  function override(action: Ps2AeRule['action'] | '') {
    if (!selected) return;
    const rest = rules.filter(r => r.id !== selected.id);
    const issue = action && (rest.length >= PS2AE_RULE_LIMIT ? '每份设计稿最多单独设置 64 层。' :
      ruleProblem(preview.layers, rest, selected, action, keepHidden));
    setNotice(issue);
    if (!issue) onRules(action ? [...rest, { id: selected.id, action }] : rest);
  }
  const filters = [
    { value: 'all', label: '全部' }, { value: 'groups', label: '组' }, { value: 'text', label: '文字' },
    { value: 'hidden', label: '隐藏' }, { value: 'review', label: '复杂图层' },
    { value: 'clip', label: '剪贴' }, { value: 'mask', label: '蒙版' },
    ...(separable > 0 ? [{ value: 'matte', label: '可拆遮罩 · ' + separable }] : []),
    { value: 'vector', label: '矢量' }, { value: 'color', label: '调色混合' }, { value: 'smart', label: '智能对象' },
    ...(delta ? [{ value: 'changes', label: '有变化' }] : []),
  ];
  const actions: SelectMenuOption<Ps2AeRule['action'] | ''>[] = [{ value: '', label: '跟随分层方式' }];
  if (selected?.canSplitMask) actions.push({ value: 'matte', label: ruleLabels.matte });
  actions.push({ value: 'protect', label: ruleLabels.protect });
  if (selected?.group && !selected.hidden && !selected.clip) {
    actions.push({ value: 'group', label: ruleLabels.group }, { value: 'ungroup', label: ruleLabels.ungroup },
      { value: 'composite', label: ruleLabels.composite });
  }
  function clearSearch() {
    onFilter({ type, query: '' });
    search.current?.focus({ preventScroll: true });
  }
  return <div className={styles.layers}>
    <div className={styles.search}>
      <div className={styles.query}>
        <label><WorkspaceIcon name="search" size={15} />
          <input ref={search} aria-label="查找图层" type="search" placeholder="图层名、类型或混合模式" value={query}
            onChange={e => onFilter({ type, query: e.target.value })}
            onKeyDown={e => { if (e.key === 'Escape' && query && !e.nativeEvent.isComposing) { e.preventDefault(); clearSearch(); } }} />
        </label>
        {query && <button type="button" aria-label="清空搜索" onClick={clearSearch}><WorkspaceIcon name="close" size={14} /></button>}
      </div>
      <SelectMenu ariaLabel="筛选图层" value={type} onChange={type => onFilter({ query, type })} options={filters}
        triggerLabel={type === 'matte' ? '可拆遮罩' : undefined}
        className={controls.select} menuClassName={controls.menu} menuWidth={164} menuAlign="end" menuMaxHeight={468} />
    </div>
    {delta && <details className={styles.changes}>
      <summary>结构对比 · {delta.changed.size} 项变化，{delta.removed.length} 项未匹配</summary>
      按图层 ID 对照，仅供复核。{delta.partial && '只对比已列出的图层。'}像素变化请看画面差值。
      {delta.removed.length > 0 && <p>未匹配 · {delta.removed.slice(0, 10).map(l => l.name).join('、')}{delta.removed.length > 10 && '…'}</p>}
    </details>}
    <div className={styles.plan}>
      <span>{stale ? '设置已变更，可直接另存' : found.length + ' 个图层'}</span>
      {stale && <button type="button" onClick={onRefresh} disabled={busy}>刷新分层预览</button>}
    </div>
    <div ref={list} className={styles.tree} role="group" aria-label="原稿图层">
      {found.map(l => {
        const rule = rules.find(r => r.id === l.id);
        const change = delta?.changed.get(l.id);
        const label = stale ? (rule ? ruleLabels[rule.action] : '') : l.action === 'bake' && l.canSplitMask ? '蒙版保真'
          : l.action === 'keep' && l.vectorMask ? '保留路径'
          : l.action === 'keep' && l.kind === 1 ? '像素层' : l.action === 'retain' && l.clipBase ? (l.clip ? '剪贴层' : '剪贴基底') : layerActionLabels[l.action];
        return <button type="button" key={l.id} onClick={() => onPick(l.id)} aria-pressed={selected?.id === l.id}
          style={{ paddingInlineStart: 8 + Math.min(l.depth, 5) * 12 }} data-hidden={l.hidden} title={l.name + ' · ' + inspectionTags(l) + (label ? ' · ' + label : '') + (change ? ' · ' + change : '')}>
          {l.hidden ? <WorkspaceIcon name="hidden" size={15} /> : l.kind === 3 ? <b>T</b> :
            <WorkspaceIcon name={l.group ? 'folder' : l.clip ? 'arrowDown' : 'image'} size={15} />}
          <span>{l.name || '未命名'}</span><small data-flagged={!!rule || !!change || l.action === 'remove'}>{change || label}</small>
        </button>;
      })}
      {!found.length && <p>没有匹配的图层</p>}
      {preview.total > preview.layers.length && <p>仅显示前 {preview.layers.length} 层，导出处理全部 {preview.total} 层。</p>}
    </div>
    {selected && <div className={styles.layerSettings}>
      <div className={styles.selection}><b>{selected.name}</b><span>{inspectionTags(selected)}</span></div>
      {canEdit ? <SelectMenu key={selected.id} disabled={busy} value={selection?.action ?? ''} ariaLabel="单独设置所选图层"
        options={actions} onChange={override} className={controls.select} menuClassName={controls.menu} />
        : <span>画板和独立版面始终保留。</span>}
      {!found.some(l => l.id === selected.id) && <button type="button" className={styles.clear}
        onClick={() => onFilter({ type: 'all', query: '' })}>清除筛选并定位所选图层</button>}
      {selection && <span>{conflict || (unmet ? '受上下层设置影响，预计保留原有外观。' :
        selection.action === 'matte' ? '成品包含被遮住的原图。发送到 AE 时尝试连接，手动拖入先显示原外观。' : selection.action === 'composite'
        ? '子层收进智能对象，AE 中作为一个部件。' : selection.action === 'protect' ? '保留该层的原有结构和剪贴关系，避免被合并或清理。' :
          selection.action === 'group' ? '保留组和文字，可进入预合成分别做动画。' : '尽量把组内图层放到上一级，影响外观时保留原组。')}</span>}
      {notice && <span role="alert">{notice}</span>}
      {tip && !notice && !selection && <span className={styles.tip}>{tip}</span>}
    </div>}
    {!!rules.length && <button type="button" className={styles.clear} disabled={busy} onClick={() => { onRules([]); setNotice(''); }}>清除 {rules.length} 项单独设置</button>}
  </div>;
}
