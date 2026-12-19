'use client';

import { useEffect, useMemo, useState } from 'react';
import styles from './AgentConnectSettings.module.css';

type SetupInfo = {
  command: string;
  args: string[];
  port: number;
  appVersion: string;
  transport: 'stdio';
  defaultPorts: { start: number; end: number };
};

type AgentId = 'codex' | 'claude-code' | 'claude-desktop' | 'deepseek-harness' | 'workbuddy' | 'antigravity' | 'doubao';

const agents: Array<{ id: AgentId; name: string; description: string }> = [
  { id: 'codex', name: 'Codex', description: '用户级 MCP 配置（TOML）' },
  { id: 'claude-code', name: 'Claude Code', description: '通过命令添加用户级 MCP' },
  { id: 'claude-desktop', name: 'Claude Desktop', description: '将 JSON 合并到 mcpServers 对象' },
  { id: 'deepseek-harness', name: 'DeepSeek Harness', description: '本地 stdio MCP 服务' },
  { id: 'workbuddy', name: 'WorkBuddy', description: '本地 MCP 服务配置' },
  { id: 'antigravity', name: 'Antigravity', description: '本地 MCP 服务配置' },
  { id: 'doubao', name: '豆包', description: '需要远程 HTTPS MCP 服务' },
];

function tomlString(value: string) {
  return JSON.stringify(value.replaceAll('\\', '/'));
}

function powershellString(value: string) {
  return "'" + value.replaceAll("'", "''") + "'";
}

function formatConfig(agent: AgentId, setup: SetupInfo) {
  const [serverPath] = setup.args;
  if (agent === 'codex') {
    return [
      '[mcp_servers.sanmao]',
      'command = ' + tomlString(setup.command),
      'args = [' + tomlString(serverPath) + ']',
      'env = { SANMAO_AGENT_PORT = ' + tomlString(String(setup.port)) + ' }',
      'tool_timeout_sec = 900',
    ].join('\n');
  }
  if (agent === 'claude-code') {
    return 'claude mcp add --scope user --transport stdio --env SANMAO_AGENT_PORT=' + setup.port + ' sanmao -- '
      + powershellString(setup.command) + ' ' + powershellString(serverPath);
  }
  if (agent === 'deepseek-harness') {
    return [
      'servers:',
      '  sanmao:',
      '    transport: stdio',
      '    command: ' + JSON.stringify(setup.command),
      '    args: [' + JSON.stringify(serverPath) + ']',
      '    env:',
      '      SANMAO_AGENT_PORT: ' + JSON.stringify(String(setup.port)),
      '    toolCallTimeoutMs: 900000',
    ].join('\n');
  }
  const server = {
    ...(agent === 'workbuddy' ? { type: 'stdio' } : {}),
    command: setup.command,
    args: [serverPath],
    env: { SANMAO_AGENT_PORT: String(setup.port) },
    ...(agent === 'workbuddy' ? { timeout: 900000 } : {}),
    ...(agent === 'antigravity' ? { timeoutSeconds: 900 } : {}),
  };
  return JSON.stringify({ mcpServers: { sanmao: server } }, null, 2);
}

export default function AgentConnectSettings() {
  const [agent, setAgent] = useState<AgentId>('codex');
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

  const selectedAgent = agents.find((item) => item.id === agent) || agents[0];
  const configText = useMemo(() => setup ? formatConfig(agent, setup) : '', [agent, setup]);
  const isDoubao = agent === 'doubao';

  async function copyConfig() {
    if (!configText) return;
    try {
      await navigator.clipboard.writeText(configText);
      setCopyState('已复制');
    } catch {
      setCopyState('复制失败，请手动选择配置内容。');
    }
    window.setTimeout(() => setCopyState(''), 2400);
  }

  return (
    <div className={styles.connect}>
      <section className={styles.card}>
        <div className={styles.cardHead}>
          <div>
            <h3>一次配置，跟随平台更新</h3>
            <p>客户端连接本机 MCP 服务。模型名称不会写入配置；图片、视频和配音请求交给 SANMAO.AI 当前的自动路由处理。</p>
          </div>
          <span className={styles.badge}>MCP · stdio</span>
        </div>
        <div className={styles.capabilities} aria-label="当前接入能力">
          <span>图片生成与改图</span>
          <span>视频生成与任务查询</span>
          <span>文字配音</span>
        </div>
        <p className={styles.note}>生成请求可能产生服务商费用。若调用超时，先查看平台生成记录，再决定是否重试。</p>
      </section>

      <section className={styles.card}>
        <label className={styles.selectorLabel} htmlFor="agent-connect-client">选择要配置的智能体</label>
        <select
          id="agent-connect-client"
          className={styles.selector}
          value={agent}
          onChange={(event) => {
            setAgent(event.target.value as AgentId);
            setCopyState('');
          }}
        >
          {agents.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <p className={styles.note}>{selectedAgent.description}</p>

        {isDoubao ? (
          <div className={styles.limitation} role="note">
            <strong>豆包当前不能直接连接这台电脑上的 localhost 服务。</strong>
            <span>豆包插件需要可从豆包侧访问的远程 HTTPS MCP 服务；本机版 SANMAO.AI 不会自动暴露到公网。若要接入豆包，需要另行部署受保护的远程服务。</span>
          </div>
        ) : (
          <>
            <ol className={styles.steps}>
              {agent === 'codex' && <li>把下面的 TOML 段落合并到用户级 Codex 配置文件的末尾。</li>}
              {agent === 'claude-code' && <li>在 PowerShell 中运行下面的命令，然后重启 Claude Code。</li>}
              {agent === 'claude-desktop' && <li>将下面的 JSON 内容合并进 Claude Desktop 配置中的 mcpServers 对象。</li>}
              {agent === 'deepseek-harness' && <li>打开 DeepSeek Harness 的 MCP 管理器设置，把下面的 sanmao 项合并到 servers 中。</li>}
              {agent === 'workbuddy' && <li>在 WorkBuddy 的 MCP 管理中新增本地 stdio 服务，并填入下面的 command、args 与 env。</li>}
              {agent === 'antigravity' && <li>将下面的 JSON 配置合并到 Antigravity 的 MCP 服务配置中。</li>}
              <li>保存后重启对应智能体。SANMAO.AI 更新模型后无需改这条配置。</li>
            </ol>
            {loadError ? (
              <p className={styles.error} role="alert">{loadError}</p>
            ) : setup ? (
              <>
                <pre className={styles.config}><code>{configText}</code></pre>
                <div className={styles.configActions}>
                  <button type="button" className={styles.primaryButton} onClick={copyConfig}>
                    {agent === 'claude-code' ? '复制 PowerShell 命令' : agent === 'deepseek-harness' ? '复制 YAML 字段' : '复制配置'}
                  </button>
                  <span aria-live="polite">{copyState}</span>
                  <small>配置由本机安装路径自动生成 · 平台版本 {setup.appVersion}</small>
                </div>
              </>
            ) : (
              <p className={styles.note}>正在读取本机接入程序位置…</p>
            )}
          </>
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.cardHead}>
          <div>
            <h3>通用 Skill</h3>
            <p>Skill 只说明如何使用 MCP 工具，不记录模型清单；模型更新由平台自动路由处理。</p>
          </div>
          <a className={styles.downloadButton} href="/agent-skills/sanmao-media/SKILL.md" download>
            下载 Skill
          </a>
        </div>
      </section>
    </div>
  );
}
