'use client';

import { useEffect, useId, useRef, useState } from 'react';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import { PS2AE, PS2AE_ASSETS, type Ps2AeAsset } from '@/packages/contracts/ps2ae';
import { PHOTOSHOP_ACCEPT } from '@/packages/contracts/photoshop';
import { formatFileSize } from '@/lib/chat-file-preview';
import { usePs2AeAvailability } from './Ps2AeFiles';
import { usePs2AeStudio } from './usePs2AeStudio';
import { Artwork, LayerList } from './Ps2AeInspection';
import Ps2AeSettingsPanel from './Ps2AeSettings';
import Ps2AeResult from './Ps2AeResult';
import styles from './workbench.module.css';

function Download({ asset, primary = false }: { asset: Ps2AeAsset; primary?: boolean }) {
  return <a className={primary ? styles.primary : styles.link} href={PS2AE.api + '?asset=' + asset} download={PS2AE_ASSETS[asset]}>
    <WorkspaceIcon name="download" size={16} />
    {{ navigator: 'AE 图层导航', importer: 'AE 导入脚本', photoshop: '下载 Photoshop 脚本' }[asset]}
  </a>;
}

function LayerArt() {
  const id = useId();
  return <svg className={styles.art} viewBox="0 0 240 164" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={id + '-glass'} x1="0" y1="0" x2=".8" y2="1">
        <stop stopColor="#f6efff" stopOpacity=".85"/><stop offset="1" stopColor="#b399ff" stopOpacity=".17"/>
      </linearGradient>
      <linearGradient id={id + '-land'} x1="0" y1="0" x2=".9" y2="1">
        <stop stopColor="#baa6ff"/><stop offset=".65" stopColor="#7760ee"/><stop offset="1" stopColor="#5141af"/>
      </linearGradient>
      <linearGradient id={id + '-sun'} x1=".2" y1="0" x2=".4" y2="1">
        <stop stopColor="#fff2d9"/><stop offset="1" stopColor="#ff9b63"/>
      </linearGradient>
    </defs>
    <g stroke="#a199e7" strokeDasharray="3 4" opacity=".7">
      <path d="M31 52v63m178-63v63M120 15v63m0 9v72"/>
      <path d="M56 29H29v23m155 80h27v-23" strokeDasharray="none"/>
    </g>
    <g transform="translate(120 110) scale(1 .48) rotate(45)">
      <rect x="-64" y="-64" width="128" height="128" rx="12" fill={'url(#' + id + '-land)'} stroke="#b1a6ff" strokeWidth="2"/>
      <path d="M-64 6C-25 21-11-44 24-18S44-12 64-16V52Q64 64 52 64H-52Q-64 64-64 52Z" fill="#403389" opacity=".7"/>
      <path d="M-29 64C-18 18 25 36 64 5V52Q64 64 52 64Z" fill="#29235b"/>
    </g>
    <g transform="translate(120 80) scale(1 .48) rotate(45)">
      <rect x="-64" y="-64" width="128" height="128" rx="12" fill={'url(#' + id + '-glass)'} stroke="#cfc6ff" strokeWidth="2"/>
      <circle cx="-16" cy="-14" r="32" fill={'url(#' + id + '-sun)'}/>
    </g>
    <g transform="translate(120 49) scale(1 .48) rotate(45)">
      <rect x="-64" y="-64" width="128" height="128" rx="12" fill={'url(#' + id + '-glass)'} stroke="#ddd5ff" strokeWidth="2"/>
      <path d="M-33-28H33V-15H8V32H-8V-15H-33Z" fill="#faf8ff"/>
    </g>
  </svg>;
}

export default function Ps2AeWorkbench() {
  const { canLaunch, canConfigure, choosing, configureNotice, chooseExecutable } = usePs2AeAvailability();
  const studio = usePs2AeStudio();
  const { files, proof, selected, tab, settings, rules, pending, run } = studio;
  const picker = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const append = useRef(false);
  const [dragging, setDragging] = useState(false);
  const working = !!pending || choosing;
  const ready = !!canLaunch && !working;
  const hasSource = !!files.length || !!proof?.current;
  const select = (more = false) => {
    append.current = more;
    picker.current?.click();
  };
  const preview = proof?.preview;
  useEffect(() => {
    if (studio.receipt || studio.notice) feedback.current?.scrollIntoView({ block: 'start' });
  }, [studio.receipt, studio.notice]);
  const sourceName = preview?.name || (files.length === 1 ? files[0].name : files.length + ' 份设计稿');
  const configure = canConfigure && <button type="button" disabled={working} className={canLaunch ? styles.link : styles.secondary}
    onClick={() => void chooseExecutable()}><WorkspaceIcon name="settings" size={16}/>
    {choosing ? '正在选择…' : canLaunch ? '更换 Photoshop 路径' : '定位 Photoshop.exe'}
  </button>;
  return (
    <main className={styles.page} data-inspecting={!!preview} data-source={hasSource && !studio.receipt}
      onDragOver={e => { e.preventDefault(); if (ready && e.dataTransfer.types.includes('Files')) setDragging(true); }}
      onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
      onDrop={e => {
        e.preventDefault();
        setDragging(false);
        if (ready && e.dataTransfer.files.length) studio.add(e.dataTransfer.files);
      }}>
      <input type="file" ref={picker} multiple hidden accept={PHOTOSHOP_ACCEPT} aria-label="添加 PSD 或 PSB"
        onChange={e => { if (e.target.files?.length) studio.add(e.target.files, append.current); e.target.value = ''; }} />
      <div className={styles.wrap}>
        <nav className={styles.nav}>
          <a href="/"><WorkspaceIcon name="leftArrow" size={16}/>SANMAO.AI</a>
          <div className={styles.actions}>
            <span className={styles.status} data-ready={!!canLaunch}>
              {canLaunch === null ? '正在检测 Photoshop…' : canLaunch ? '已检测到 Photoshop' : '手动脚本模式'}
            </span>
            {studio.recall && <button type="button" onClick={studio.recall} disabled={working}>上次成品</button>}
          </div>
        </nav>
        <header className={styles.header}>
          <div>
            <h1>PS <span>→</span> AE 动画分层</h1>
            <p>在本机另存分层 PSD，保留所有画板，不覆盖原稿。</p>
          </div>
          {canLaunch && <div className={styles.actions}>
            {hasSource && <button type="button" className={styles.secondary} disabled={!ready} onClick={() => select()}>
              <WorkspaceIcon name="folder" size={16}/>更换原稿</button>}
            <button type="button" className={styles.secondary} disabled={!ready} onClick={() => void run('readCurrent')}
              title="重新读取会重置单独设置，保留改稿对比基准">
              <WorkspaceIcon name="preview" size={16}/>{proof?.current ? '重新读取 PS 当前文档' : '读取 PS 当前文档'}</button>
          </div>}
        </header>
        {configureNotice && <p className={styles.notice} role="status">{configureNotice}</p>}
        {pending && <div role="status" className={styles.progress}><i/>{pending}</div>}
        {(studio.notice || studio.receipt) && <div ref={feedback} className={styles.feedback}>
          {studio.notice && <p className={styles.notice} role="alert">{studio.notice}</p>}
          {studio.receipt && <div className={styles.delivery}><Ps2AeResult {...studio.receipt} dismiss={studio.close} inline /></div>}
        </div>}
        <div className={styles.workspace} data-dragging={dragging} aria-busy={working}>
          <section className={styles.stage} aria-label="原稿与动效预检">
            {hasSource && <div className={styles.fileHead}>
              <WorkspaceIcon name="file" size={17}/><bdi>{sourceName}</bdi>
              <span>{proof?.current ? 'PS 当前文档' : formatFileSize(files.reduce((total, f) => total + f.size, 0))}</span>
              <button type="button" aria-label="清空选稿" disabled={working} onClick={() => studio.replace([])}><WorkspaceIcon name="close" size={16}/></button>
            </div>}
            {preview && proof ? <Artwork key={preview.revision} preview={preview} selected={selected} busy={working} onPick={studio.pick}
              onMove={move => void run('move', move)} move={proof.move} baseline={studio.baseline} onPin={studio.setBaseline} />
            : hasSource ? <div className={styles.queue}>
              {files.length === 1 ? <div className={styles.preflight}>
                <LayerArt/>
                <h2>先看分层效果</h2>
                <p>点选画面试移部件，临时隐藏查看底图，按动画需要保留或合并图层。</p>
                <button type="button" className={styles.secondary} disabled={!ready || !!studio.problem} onClick={() => void run('check')}>
                  <WorkspaceIcon name="preview" size={17}/>预检图层
                </button>
              </div> : <>
                <ul>{files.map((f, i) => <li key={i}>
                  <WorkspaceIcon name="file" size={16}/><bdi>{f.name}</bdi>
                  <span>{formatFileSize(f.size)}</span><button type="button" disabled={working} aria-label={'移除 ' + f.name}
                    onClick={() => studio.replace(files.filter((_, index) => i !== index))}><WorkspaceIcon name="close" size={16}/></button>
                </li>)}</ul>
                <p>批量使用同一套分层设置。只选一份原稿时可预检和试移。</p>
              </>}
              <button type="button" className={styles.link} disabled={!ready} onClick={() => select(true)}><WorkspaceIcon name="plus" size={15}/>继续添加</button>
            </div> : <div className={styles.empty}>
              <LayerArt/>
              <h2>{canLaunch === false ? '使用 Photoshop 脚本' : '把设计稿拖到这里'}</h2>
              <p>{canLaunch === false ? '在 Photoshop 的「文件 → 脚本 → 浏览」中运行，选择分层方式后另存。'
                : '支持 PSD 和 PSB · 可多选，单份可预检'}</p>
              <div className={styles.actions}>
                {canLaunch === false ? <><Download asset="photoshop" primary />{configure}</> :
                  <button type="button" className={styles.primary} disabled={!ready} onClick={() => select()}>
                    <WorkspaceIcon name="folder" size={18}/>选择 PSD / PSB
                  </button>}
              </div>
              {canLaunch && <button type="button" className={styles.link} disabled={!ready} onClick={() => void run('choose')}>
                在 Photoshop 中选稿并整理<WorkspaceIcon name="upRight" size={15}/>
              </button>}
            </div>}
            {dragging && <div className={styles.drop}>{hasSource ? '松开替换选稿' : '松开添加设计稿'}</div>}
          </section>
          <aside className={styles.side} aria-label="分层与导出">
            {preview && <div className={styles.tabs}>
              <button type="button" aria-pressed={tab === 'layers'} onClick={() => studio.setTab('layers')}>图层 · {preview.total}</button>
              <button type="button" aria-pressed={tab === 'settings'} onClick={() => studio.setTab('settings')}>分层设置</button>
            </div>}
            {preview && tab === 'layers' ? <LayerList preview={preview} selected={selected} onPick={studio.pick} baseline={studio.baseline}
              rules={rules} onRules={studio.setRules} stale={studio.stale} busy={working} keepHidden={settings.keepHidden} onRefresh={() => void run('refresh')} />
              : <Ps2AeSettingsPanel value={settings} onChange={studio.setSettings} disabled={working || !canLaunch}/>}
            <div className={styles.export}>
              {canLaunch === false ? <p>手动模式下，在 Photoshop 中设置分层选项并查看报告。</p> : <>
                {preview && <div className={styles.summary}>
                  <span>{{ motion:'动画制作', detail:'精细分层', fidelity:'画面保真' }[settings.mode]}</span>
                  <span>{rules.length ? rules.length + ' 项单独设置' : '另存为 PSD'}</span>
                </div>}
                <button type="button" className={styles.primary} disabled={!ready || !hasSource || !!studio.problem}
                  onClick={() => void run('save')}><WorkspaceIcon name="rightArrow" size={17}/>
                  {pending ? '正在处理…' : files.length > 1 ? '整理 ' + files.length + ' 份设计稿' : '另存分层 PSD'}
                </button>
                <p>{proof?.current ? '默认另存到原稿旁，未保存的文档会提示选择位置。' : '在 Photoshop 中选择保存位置，重名自动编号。'}</p>
              </>}
            </div>
          </aside>
        </div>
        <footer className={styles.footer}>
          <details>
            <summary><WorkspaceIcon name="chevron" size={16}/>使用说明与脚本</summary>
            <div className={styles.guide}>
              <section><h2>本机整理</h2>
                <p>每份原稿生成一份 _AE.psd，重名自动编号。预检中的试移和隐藏只作用于临时副本。选择新稿会清除单独设置。</p>
                <p>扫光可单独试移。纹理跟随主体时选「连同剪贴组」，整件产品一起动时选上级组。用「影响范围」检查漏掉的字标或投影。</p>
                <p>只做安全清理时保留原分组。保底副本未完成优化。若原稿很大，可在 Photoshop 中选稿。</p>
                <div className={styles.actions}>{canLaunch && configure}<Download asset="photoshop"/></div>
              </section>
              <section><h2>导入 After Effects</h2>
                <p>整理后点「发送到 AE」，按图层大小导入到当前工程。回传首帧需要 AE 允许脚本写入文件。</p>
                <p>手动导入选「合成 - 保持图层大小」，或通过「文件 → 脚本 → 运行脚本文件」打开导入脚本。导航可按名称、编号或参考图找部件。</p>
                <p>双击定位后打开「动效工具」，设置锚点、建总控、转文字或生成路径描边。PSD 参考图是静态底图，核对动画请看 AE 合成。</p>
                <div className={styles.actions}><Download asset="importer"/><Download asset="navigator"/></div>
              </section>
            </div>
          </details>
          <span>_AE.psd · 原稿保留</span>
        </footer>
      </div>
    </main>
  );
}
