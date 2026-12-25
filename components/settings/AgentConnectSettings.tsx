'use client';

import { useState } from 'react';
import styles from './AgentConnectSettings.module.css';

const installInstruction = [
  '请在当前这台电脑上，把 SANMAO.AI 安装到我正在使用的智能体里，并验证连接。',
  '我授权你使用本机终端、浏览器/桌面状态与文件配置能力，按此客户端支持的方式操作。',
  '',
  '先在本机发现正在运行的 SANMAO.AI：',
  '1. 优先检查当前桌面或浏览器中已打开的 SANMAO.AI 页面，读取它的本机地址；若无法读取，依次检查 127.0.0.1 的 3210–3220 端口及旧版 3000–3010 端口的 /api/health。仍未找到时，检查本机运行中的 SANMAO.AI 启动器或进程配置，发现自定义端口后再验证 /api/health。',
  '2. 只接受 health JSON 中 service 为 sanmao-ai-studio 的本机地址。不要使用远程主机或其他电脑的路径。',
  '3. 对确认的同一地址读取 /api/agent-connect/setup；使用返回的 command、args、skillPath、port，按原值配置，不要猜测安装目录。',
  '',
  'MCP 名称为 sanmao，使用客户端支持的本机 stdio；把 SANMAO_AGENT_PORT 设为返回的 port，调用超时设为 900 秒。平台会自动选择当前可用模型。',
  '读取返回的 skillPath，并按当前客户端约定安装到用户级 Skill 目录。',
  '只新增或更新 sanmao 配置，保留其他设置。无需下载额外软件；完成后按需重载客户端，并调用 sanmao_platform_status 验证连接。',
  '如果找不到本机健康检查，报告需要先在这台电脑启动 SANMAO.AI；如果客户端不能访问本机终端/文件或不支持 stdio，说明具体限制并停止。不要让我手动编辑文件或执行命令，也不要声称未验证的安装已成功。',
].join('\n');

export default function AgentConnectSettings() {
  const [copyState, setCopyState] = useState('');

  async function copyInstruction() {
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
            <p>复制内容不含任何人的安装路径。智能体会在当前电脑发现 SANMAO.AI，并从本机读取实际路径；请把指令发给这台电脑上具备本机配置能力的智能体。平台会自动使用当前可用模型。</p>
          </div>
          <span className={styles.badge}>MCP · stdio</span>
        </div>
        <div className={styles.capabilities} aria-label="当前接入能力">
          <span>图片生成与改图</span>
          <span>视频生成与任务查询</span>
          <span>文字配音</span>
        </div>
        <p className={styles.note}>需要该智能体能操作本机终端、配置文件或桌面。生成请求可能产生服务商费用；若调用超时，请先查看平台生成记录再决定是否重试。</p>
        <>
          <div className={styles.configActions}>
            <button type="button" className={styles.primaryButton} onClick={copyInstruction}>
              复制一键安装指令
            </button>
            <span aria-live="polite">{copyState}</span>
            <small>复制后发给当前这台电脑上的智能体</small>
          </div>
          <details className={styles.instructionPreview}>
            <summary>预览通用安装指令</summary>
            <pre className={styles.config}><code>{installInstruction}</code></pre>
          </details>
        </>
      </section>
    </div>
  );
}
