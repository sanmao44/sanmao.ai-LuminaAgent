'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import type { DesignOptions, MotionBoard } from '@/packages/contracts/figma-psd';
import { PS2AE } from '@/packages/contracts/ps2ae';
import { convertDesign } from '@/apps/api/figma-psd-application';
import { fetchBoards } from '@/lib/figma-psd/figma';
import { localSvgs } from '@/lib/figma-psd/local';
import { renderBoard } from '@/lib/figma-psd/raster';
import { downloadBundle } from '@/lib/figma-psd/animation';
import SelectMenu from '@/components/SelectMenu';
import { useFigmaConnection } from './useFigmaConnection';
import { sampleBoard, sampleSvg } from '@/lib/figma-psd/example';
import { MotionPreview } from './MotionPreview';
import s from './workbench.module.css';

type Mode = 'svg' | 'link';
const sampleImage = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sampleSvg);

export default function FigmaPsdWorkbench({ portable = false }: { portable?: boolean }) {
  const [mode, setMode] = useState<Mode>('link');
  const [url, setUrl] = useState('');
  const { token, remember, saved, showAuth, setShowAuth, saving, storageError, update } = useFigmaConnection();
  const [dark, setDark] = useState(false);
  const [options, setOptions] = useState<DesignOptions>({ scale: 1, split: 'elements' });
  const [output, setOutput] = useState('ae');
  const [boards, setBoards] = useState<MotionBoard[]>([]);
  const [example, setExample] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController>(null);
  const sourceInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (portable) setDark(document.documentElement.dataset.theme === 'dark');
    return () => controller.current?.abort();
  }, [portable]);

  function toggleTheme() {
    const theme = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    setDark(!dark);
    try { localStorage.setItem('sanmao-figma-ae-theme', theme); } catch { /* Session only. */ }
  }

  function download(list: MotionBoard[], ae: boolean) {
    try { setStatus('已请求下载 ' + downloadBundle(list, ae) + '，请查看浏览器下载列表。'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '导出失败，请降低倍率后再试。'); }
  }

  async function run(demo = false) {
    if (controller.current) return;
    const abort = new AbortController(); controller.current = abort;
    setBusy(true); setError(''); setStatus('正在准备…');
    try {
      const link = !demo && mode === 'link';
      const source = link ? { link: url } : { files: demo ? [sampleBoard] : localSvgs(files) };
      const result = await convertDesign(source, options, {
        resolve: (ref, signal) => fetchBoards(ref, token, signal), render: renderBoard,
      }, abort.signal, setStatus);
      abort.signal.throwIfAborted();
      const { boards: ready, errors } = result;
      setExample(demo); setBoards(ready);
      setStatus('已生成 ' + ready.length + ' 个画板，' + ready.reduce((n, b) => n + b.layers.length, 0) + ' 个独立图层。');
      setError(errors.length ? '以下画板未导出，其他画板可手动下载：\n' + errors.join('\n') : '');
      if (!demo && !errors.length && output !== 'preview') download(ready, output === 'ae');
    } catch (cause) {
      setError(abort.signal.aborted ? '' : cause instanceof Error ? cause.message : '转换失败，请重试。');
      setStatus(abort.signal.aborted ? '已停止处理。' : '');
      if (cause instanceof Error && cause.message.includes('令牌失效')) setShowAuth(true);
    } finally { controller.current = null; setBusy(false); }
  }

  function choose(input: FileList | null) {
    if (!input?.length || busy) return;
    const next = Array.from(input);
    if (next.some(f => !/\.svg$/i.test(f.name))) { setError('请从 Figma 导出 SVG 后再拖入，不支持直接拆分截图或 .fig 文件。'); return; }
    setFiles(next); setMode('svg'); setBoards([]); setStatus(''); setError('');
  }
  function onDrop(e: DragEvent) { e.preventDefault(); setDrag(false); choose(e.dataTransfer.files); }
  function reset() {
    setStatus(''); setError(''); setBoards([]);
    requestAnimationFrame(() => sourceInput.current?.focus());
  }
  const ready = mode === 'link' ? !!url.trim() && !!token.trim() : !!files.length;
  return <main className={s.page} onDragOver={e => { e.preventDefault(); if (!busy && e.dataTransfer.types.includes('Files')) setDrag(true); }}
    onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDrag(false); }} onDrop={onDrop}>
    <div className={s.shell}>
      <nav className={s.nav} aria-label="工作区">{portable ? <span><WorkspaceIcon name="motion"/>动画分层工具 · 独立版</span> : <a href="/"><WorkspaceIcon name="leftArrow" size={16}/>SANMAO.AI</a>}
        {portable ? <button type="button" onClick={toggleTheme} aria-label={dark ? '切换到浅色' : '切换到深色'}><WorkspaceIcon name={dark ? 'sun' : 'moon'} size={16}/>{dark ? '浅色' : '深色'}</button> : <a href={PS2AE.page}>PS 图层整理<WorkspaceIcon name="rightArrow" size={15}/></a>}
      </nav>
      <header className={s.hero}><div><h1>Figma <span><WorkspaceIcon name="rightArrow" size={28}/></span> AE 动画分层</h1>
        <p>每个画板生成一份分层 PSD。用随包脚本导入 AE，图层位置和大小随稿保留。</p></div>
        {!!boards.length && <button className={s.secondary} type="button" onClick={reset}><WorkspaceIcon name="leftArrow" size={15}/>更换设计或设置</button>}
      </header>
      {error && <p className={s.error} role="alert">{error}</p>}
      <input id="figma-svg" ref={fileRef} hidden type="file" accept="image/svg+xml,.svg" multiple disabled={busy} onChange={e => { choose(e.target.files); e.target.value = ''; }}/>
      {!boards.length ? <div className={s.start}>
        <form noValidate className={s.connect} onSubmit={e => {e.preventDefault(); if (ready) void run();}}>
          <fieldset disabled={busy} className={s.fields}>
            <div className={s.switches} role="group" aria-label="设计来源">{(['link','svg'] as const).map(item =>
              <button key={item} type="button" aria-pressed={mode === item} onClick={() => {setMode(item); setError(''); setStatus('');}}>
                <WorkspaceIcon name={item === 'link' ? 'link' : 'upload'} size={16}/>{item === 'link' ? 'Figma 链接' : '本地 SVG'}</button>)}</div>
            {mode === 'link' ? <>
              <label className={s.label} htmlFor="figma-url">设计文件、页面或画板链接</label>
              <input id="figma-url" ref={sourceInput} className={s.input} type="url" spellCheck={false} autoComplete="off" placeholder="https://www.figma.com/design/…" value={url} onChange={e => setUrl(e.target.value)}/>
              <div className={s.row}><label className={s.label} htmlFor="figma-token">{!showAuth ? '已记住本机 Figma 令牌' : 'Figma API 只读令牌'}</label>
                {saved && !saving && !storageError && <button type="button" className={s.link} onClick={() => setShowAuth(v => !v)}>{showAuth ? '收起' : '更改'}</button>}
                {saved && <button type="button" className={s.link} onClick={() => update('', false)}>忘记令牌</button>}
                <a className={s.link} target="_blank" rel="noreferrer" href="https://developers.figma.com/docs/rest-api/authentication/#generate-a-personal-access-token">创建说明<WorkspaceIcon name="upRight" size={13}/></a></div>
              {showAuth && <><input id="figma-token" className={s.input} type="password" autoComplete="off" spellCheck={false} placeholder="只需 file_content:read 权限" value={token} onChange={e => update(e.target.value, remember)}/>
                <div className={s.remember}>
                  <label className={s.check}><input type="checkbox" checked={remember} onChange={e => update(token, e.target.checked)}/>在此浏览器加密记住令牌</label>
                  <span role="status">{saving ? '正在保存…' : remember && saved && !storageError ? '已加密保存' : ''}</span>
                </div></>}
              {storageError && <p role="alert" className={s.error}>{storageError}</p>}
              <p className={s.help}>令牌只发送给 Figma。勾选后立即保存，下次用同一浏览器打开即可。也可切换到「本地 SVG」，无需令牌。</p>
            </> : <>
              <button className={s.drop} type="button" onClick={() => fileRef.current?.click()}><WorkspaceIcon name="upload" size={23}/>
                <strong>{files.length ? '已选 ' + files.length + ' 份 SVG，点击重选' : '拖入 SVG 或点击选择画板'}</strong>
                <span>{files.length ? files.map(f => f.name).join('、') : '支持多选，无需 Figma 令牌'}</span></button>
              <p className={s.help}>Figma 选中画板 → 导出 SVG。建议勾选「包含 id 属性」，以保留更多图层名称。</p>
            </>}
            <div className={s.options}>
              <div>拆分方式<SelectMenu<DesignOptions['split']> ariaLabel="拆分方式" value={options.split} disabled={busy}
                className={s.select} menuClassName={s.menu} onChange={split => setOptions(o => ({ ...o, split }))}
                options={[{ value:'elements', label:'按可见元素' }, { value:'groups', label:'按组拆分' }]}/></div>
              <div>输出倍率<SelectMenu<DesignOptions['scale']> ariaLabel="输出倍率" value={options.scale} disabled={busy}
                className={s.select} menuClassName={s.menu} onChange={scale => setOptions(o => ({ ...o, scale }))}
                options={[{ value:1, label:'1× 原尺寸' }, { value:2, label:'2× 放大' }]}/></div>
              <div>完成后<SelectMenu ariaLabel="完成后" value={output} disabled={busy}
                className={s.select} menuClassName={s.menu} onChange={setOutput}
                options={[{ value:'ae', label:'下载 AE 包' }, { value:'psd', label:'下载 PSD' }, { value:'preview', label:'仅预览' }]}/></div>
            </div>
            <label className={s.check}><input type="checkbox" checked={options.organize !== false} onChange={e => setOptions({...options, organize: e.target.checked})}/>智能分组（最多 5 组，保留图层顺序）</label>
            <button disabled={!ready} className={s.primary} type="submit"><WorkspaceIcon name={output === 'preview' ? 'preview' : 'download'} size={17}/>{busy ? '正在拆分…' : output === 'preview' ? '拆分并预览' : output === 'ae' ? '拆分并下载 AE 动画包' : '拆分并下载分层 PSD'}</button>
          </fieldset>
        </form>
        <aside className={s.example}><div className={s.exampleHead}><h2>先用样稿试试</h2><span>无需授权</span></div>
          <img width="1280" height="720" src={sampleImage} alt="环行计划样稿：行星、轨道、卫星和标题分别成层"/>
          <p>单独旋转星环、移动卫星或替换标题。先检查图层，再把样稿导入 AE。</p>
          <button className={s.secondary} disabled={busy} type="button" onClick={() => void run(true)}><WorkspaceIcon name="preview" size={16}/>拆分示例画板</button>
        </aside>
      </div> : <MotionPreview boards={boards} demo={example} download={ae => download(boards,ae)}/>}
      <div role="status" aria-live="polite" className={s.progress}>{busy && <i/>}{status}{busy && <button type="button" className={s.secondary} onClick={() => controller.current?.abort()}>停止处理</button>}</div>
      <details className={s.notes}><summary>读取授权和导出范围</summary>
        <p>Figma 链接读取需要你自己的 Figma API 令牌。这不是 SANMAO 平台授权。Figma 网页登录不会自动授权独立工具。这与 SANMAO 平台账号或套餐权限无关。用能打开原稿的 Figma 账号，在设置 → 安全 → 个人访问令牌中只选 file_content:read。请勿把令牌发到聊天或放进链接。</p>
        <p>令牌仅用于浏览器直连 api.figma.com。本机服务可转发画板 SVG 的临时下载地址，不接收令牌。加密记录只在当前浏览器和地址下可用，独立版与平台版不共享。公用设备请勿勾选，隐私窗口关闭后可能丢失。</p>
        <p>按可见画板输出，隐藏层不导出。已合并的位图不会再拆开。滤镜或透明度组可能合成一层，混合模式和背景模糊可能与原稿不同。每批最多 48 个画板，每板 600 层、2400 万像素。</p>
        <p>设计与开发：sanmao鸽。工具不会给导出的 PSD 或 AE 素材添加水印。原稿及素材权利归各自权利人，Figma、Adobe 和 After Effects 为各自权利人的商标。</p>
      </details>
      <footer className={s.footer}>© 2026 sanmao鸽 · 保留所有权利</footer>
    </div>
    {drag && <div className={s.overlay}>释放以添加 SVG 画板</div>}
  </main>;
}
