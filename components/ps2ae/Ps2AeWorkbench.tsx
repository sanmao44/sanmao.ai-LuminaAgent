'use client';

import WorkspaceIcon from '@/components/WorkspaceIcon';
import { PS2AE, PS2AE_ASSETS, type Ps2AeAsset } from '@/packages/contracts/ps2ae';
import styles from './workbench.module.css';
import { usePs2AeAvailability, usePs2AeFiles } from './Ps2AeFiles';

function Download({ asset, primary = false }: { asset: Ps2AeAsset; primary?: boolean }) {
  return (
    <a className={primary ? styles.primary : styles.link} href={`${PS2AE.api}?asset=${asset}`} download={PS2AE_ASSETS[asset]}>
      <WorkspaceIcon name="download" size={17} />
      {asset === 'navigator' ? '下载 AE 图层导航' : '下载 Photoshop 脚本'}
    </a>
  );
}

function LayerExample() {
  return (
    <figure className={styles.example}>
      <figcaption><WorkspaceIcon name="file" size={16} />海报_AE.psd<small>结构示例</small></figcaption>
      <ul>
        <li><WorkspaceIcon name="preview" size={15} /><WorkspaceIcon name="folder" size={16} />画板 1 · 主视觉</li>
        <li className={styles.child}><WorkspaceIcon name="folder" size={16} />文字</li>
        <li className={styles.child}><WorkspaceIcon name="image" size={16} />#01 产品主体</li>
        <li className={styles.child}><WorkspaceIcon name="image" size={16} />#02 背景</li>
        <li className={styles.hidden}><WorkspaceIcon name="hidden" size={15} /><WorkspaceIcon name="folder" size={16} />画板 2 · 备选版</li>
      </ul>
    </figure>
  );
}

export default function Ps2AeWorkbench() {
  const availability = usePs2AeAvailability();
  const { canLaunch, canConfigure, choosing, configureNotice, chooseExecutable } = availability;
  const tool = usePs2AeFiles('workbench', PS2AE.command);
  return (
    <main className={styles.page} onDragOver={event => event.preventDefault()} onDrop={event => {
      event.preventDefault();
      if (canLaunch && !tool.pending) tool.take(event.dataTransfer.files);
    }}>
      {tool.dialog}
      <div className={styles.wrap}>
        <nav><a href="/"><WorkspaceIcon name="leftArrow" size={16} />返回 SANMAO.AI</a></nav>
        <div className={styles.sheet}>
          <header className={styles.header}>
            <div className={styles.intro}>
              <h1>{PS2AE.name}</h1>
              <p>把设计稿另存为适合 AE 动画的分层 PSD。保留所有画板，包括隐藏画板。仅在本机处理，不覆盖原稿。</p>
              <div className={styles.actions}>
                {canLaunch === null ? <button type="button" className={styles.primary} disabled>正在检测本机环境…</button> : canLaunch ? <>
                  <button type="button" className={styles.primary} disabled={tool.pending || choosing} onClick={tool.open}>
                    <WorkspaceIcon name="folder" size={18} />选择 PSD / PSB
                  </button>
                  <button type="button" className={styles.link} disabled={tool.pending || choosing} onClick={tool.selectInPhotoshop}>在 Photoshop 中选稿</button>
                  {canConfigure && <button type="button" className={styles.link} disabled={tool.pending || choosing} onClick={() => void chooseExecutable()}>
                    {choosing ? '正在选择…' : '更换 Photoshop 路径'}
                  </button>}
                </> : canConfigure ? <button type="button" className={styles.primary} disabled={choosing} onClick={() => void chooseExecutable()}>
                  <WorkspaceIcon name="folder" size={18} />{choosing ? '正在选择…' : '定位 Photoshop.exe'}
                </button> : <Download asset="photoshop" primary />}
                {canLaunch && <Download asset="photoshop" />}
                {canLaunch === false && canConfigure && <Download asset="photoshop" />}
                {tool.recall && <button type="button" className={styles.link} onClick={tool.recall}>查看上次成品</button>}
              </div>
              {canLaunch !== null && <p className={styles.status}>
                {canLaunch ? '可多选，也可直接拖到此页。已在 Photoshop 打开？选择「在 Photoshop 中选稿」可用当前文档。'
                  : canConfigure ? '未检测到 Photoshop 安装路径。定位一次 Photoshop.exe 后会记住本机路径，之后自动直连。'
                    : '未检测到可直连的 Photoshop。请在 Photoshop 中运行下载的脚本，手动处理结果不会回传到此页。'}
              </p>}
              {configureNotice && <p className={styles.status} role="status">{configureNotice}</p>}
            </div>
            <LayerExample />
          </header>
          {tool.receipt}
          <section className={styles.guide}>
            <h2>从选稿到导入</h2>
            <ol>
              <li><strong>选择原稿和保存位置</strong><p>{canLaunch ? '在页面选稿后，切换到 Photoshop 选择输出文件夹。直接在 Photoshop 选稿则默认保存在原稿旁。' : canConfigure ? '先定位 Photoshop.exe 并保存本机路径，再回到页面选稿直连；也可在 Photoshop 的「文件 → 脚本 → 浏览」中运行 PS2AE.jsx。' : '在 Photoshop 的「文件 → 脚本 → 浏览」中运行 PS2AE.jsx，选稿后默认保存在原稿旁。'}未保存的文档会提示选择位置。</p></li>
              <li><strong>核对分层副本</strong><p>每份原稿生成一个 <bdi>_AE.psd</bdi>，重名自动编号。检查画板、分区文字和智能对象。报告里的「仅安全清理」保留原分组，「保底副本」表示没有完成优化。</p></li>
              <li><strong>导入 After Effects</strong><p>在 AE 中导入副本，选择「合成 - 保持图层大小」。打开合成，核对颜色、混合模式和文字位置。</p></li>
            </ol>
          </section>
          <section className={styles.navigator}>
            <div><h2>AE 图层导航 <span>可选</span></h2>
              <p>选中总合成，从「文件 → 脚本 → 运行脚本文件」加载导航脚本，按编号、文字或画面位置查找部件。滚轮缩放，拖动平移，点倍率回全图。</p>
            </div>
            <Download asset="navigator" />
          </section>
        </div>
      </div>
    </main>
  );
}
