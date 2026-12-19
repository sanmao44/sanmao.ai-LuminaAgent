'use client';

import { useEffect, useMemo, useState } from 'react';
import styles from './AgentConnectSettings.module.css';

type SetupInfo = {
  command: string;
  args: string[];
  skillPath: string;
  port: number;
  transport: 'stdio';
  defaultPorts: { start: number; end: number };
};

function formatInstallInstruction(setup: SetupInfo) {
  return [
    '请直接在这台电脑上为你当前运行的智能体安装并连接 SANMAO.AI，不要只告诉我怎么操作。',
    '我授权你使用本机终端、文件或桌面能力，按当前客户端支持的方式完成安装。',
    '',
    'MCP（平台会自动选择当前模型，模型调整后无需重新配置）：',
    `- 名称 sanmao；本机 stdio；command ${JSON.stringify(setup.command)}`,
    `- args ${JSON.stringify(setup.args)}；环境变量 SANMAO_AGENT_PORT=${setup.port}；超时 900 秒`,
    '',
    `请读取 Skill 文件 ${JSON.stringify(setup.skillPath)}，按本客户端约定安装到用户级 Skill 目录。`,
    '',
    '只新增或更新 sanmao 这一项，保留其余设置。完成后按需重载客户端，确认工具已加载并调用 sanmao_platform_status 自检。不要让我手动编辑文件或执行命令；只有客户端本身要求授权时才提示我。若你无法操作本机，或客户端不支持本机 stdio，请如实说明原因，不能声称安装成功。',
  ].join('\n');
}

export default function AgentConnectSettings() {
  const [setup, setSetup] = useState<SetupInfo | null>(null);
  const [loadError, setLoadError] = useState('');
  const [copyState, setCopyState] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/agent-connect/setup', { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json() as SetupInfo & { error?: string };
        if (!response.ok) throw new Error(payload.error || '读取本机配置失败。');
        if (active) setSetup(payload);
      })
      .catch((error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error.message : '读取本机配置失败。');
      });
    return () => { active = false; };
  }, []);

  const installInstruction = useMemo(() => setup ? formatInstallInstruction(setup) : '', [setup]);

  async function copyInstruction() {
    if (!installInstruction) return;
    try {
      await navigator.clipboard.writeText(installInstruction);
      setCopyState('已复制，发送给智能体即可');
    } catch {
      setCopyState('复制失败，请检查浏览器剪贴板权限。');
    }
    window.setTimeout(() => setCopyState(''), 2400);
  }

  return (
    <div className={styles.connect}>
      <section className={styles.card}>
        <div className={styles.cardHead}>
          <div>
            <h3>发给智能体，一次自动接入</h3>
            <p>复制一条指令发给你正在使用的智能体，由它在这台电脑上完成安装并验证连接。平台会自动使用当前可用模型。</p>
          </div>
          <span className={styles.badge}>MCP · stdio</span>
        </div>
        <div className={styles.capabilities} aria-label="当前接入能力">
          <span>图片生成与改图</span>
          <span>视频生成与任务查询</span>
          <span>文字配音</span>
        </div>
        <p className={styles.note}>需要该智能体能操作本机终端、配置文件或桌面。生成请求可能产生服务商费用；若调用超时，请先查看平台生成记录再决定是否重试。</p>
        {loadError ? (
          <p className={styles.error} role="alert">{loadError}</p>
        ) : setup ? (
          <>
            <div className={styles.configActions}>
              <button type="button" className={styles.primaryButton} onClick={copyInstruction}>
                复制一键安装指令
              </button>
              <span aria-live="polite">{copyState}</span>
              <small>复制后直接发给你正在使用的智能体</small>
            </div>
            <details className={styles.instructionPreview}>
              <summary>预览安装指令</summary>
              <pre className={styles.config}><code>{installInstruction}</code></pre>
            </details>
          </>
        ) : (
          <p className={styles.note}>正在读取本机接入程序位置…</p>
        )}
      </section>
    </div>
  );
}
