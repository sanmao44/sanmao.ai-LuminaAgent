import { resolveRemoteMcpServer } from '@/packages/contracts/mcp';
import { matchesPluginInstallation, type PluginCatalogEntry, type PluginInstalledComponents, type PluginOrigin } from '@/packages/contracts/plugin';

export type InstalledSkill = PluginInstalledComponents['skills'][number];
export type InstalledMcpServer = PluginInstalledComponents['mcpServers'][number];

type PluginIdentity = { key: string; name: string; format: string; origin?: PluginOrigin };

type InstalledPluginGroup = PluginIdentity & {
  kind: 'plugin';
  skills: InstalledSkill[];
  mcpServers: InstalledMcpServer[];
  pendingCount: number;
  enabledCount: number;
  disabledCount: number;
  enabledMcpCount: number;
  disabledMcpCount: number;
};

type StandaloneSkillGroup = { kind: 'skill'; key: string; skill: InstalledSkill };
type StandaloneMcpGroup = { kind: 'mcp'; key: string; server: InstalledMcpServer };
export type InstalledComponentGroup = InstalledPluginGroup | StandaloneSkillGroup | StandaloneMcpGroup;
export type InstalledSkillGroup = InstalledPluginGroup | StandaloneSkillGroup;

function formatLabel(value: string) {
  const normalized = value.toLocaleLowerCase('en-US');
  const label = normalized === 'codex' ? 'Codex' : normalized === 'claude' ? 'Claude' : normalized === 'portable' ? '兼容' : normalized === 'mcp' ? 'MCP' : normalized;
  return label ? `${label} 插件` : '插件';
}

function skillIdentity(skill: InstalledSkill): PluginIdentity | null {
  const origin = skill.pluginOrigin;
  return origin?.key ? { key: origin.key, name: origin.name, format: formatLabel(origin.format), origin } : null;
}

function mcpIdentity(server: InstalledMcpServer): PluginIdentity | null {
  const origin = server.pluginOrigin;
  return origin?.key ? { key: origin.key, name: origin.name, format: formatLabel(origin.format), origin } : null;
}

/** Build a display projection only; skill review and MCP authorization remain independently owned. */
export function groupInstalledComponents(skills: readonly InstalledSkill[], mcpServers: readonly InstalledMcpServer[]): InstalledComponentGroup[] {
  const groups: InstalledComponentGroup[] = [];
  const pluginGroups = new Map<string, InstalledPluginGroup>();
  const ensurePluginGroup = (identity: PluginIdentity) => {
    let group = pluginGroups.get(identity.key);
    if (!group) {
      group = {
        kind: 'plugin', ...identity, skills: [], mcpServers: [],
        pendingCount: 0, enabledCount: 0, disabledCount: 0, enabledMcpCount: 0, disabledMcpCount: 0,
      };
      pluginGroups.set(identity.key, group);
      groups.push(group);
    } else if (!group.origin && identity.origin) {
      group.origin = identity.origin;
      group.name = identity.origin.name;
      group.format = formatLabel(identity.origin.format);
    }
    return group;
  };

  for (const skill of skills) {
    const identity = skillIdentity(skill);
    if (!identity) {
      groups.push({ kind: 'skill', key: `skill:${skill.id}`, skill });
      continue;
    }
    const group = ensurePluginGroup(identity);
    group.skills.push(skill);
    if (skill.pending) group.pendingCount += 1;
    else if (skill.enabled) group.enabledCount += 1;
    else group.disabledCount += 1;
  }

  for (const server of mcpServers) {
    const identity = mcpIdentity(server);
    if (!identity) {
      groups.push({ kind: 'mcp', key: `mcp:${server.id}`, server });
      continue;
    }
    const group = ensurePluginGroup(identity);
    group.mcpServers.push(server);
    if (server.enabled) group.enabledMcpCount += 1;
    else group.disabledMcpCount += 1;
  }
  return groups;
}

/** Legacy skills-only projection retained for callers that only need the skill grouping. */
export function groupInstalledSkills(skills: readonly InstalledSkill[]): InstalledSkillGroup[] {
  return groupInstalledComponents(skills, []).filter((group): group is InstalledSkillGroup => group.kind !== 'mcp');
}

export function findCatalogInstallation(
  plugin: PluginCatalogEntry, groups: readonly InstalledComponentGroup[], servers: readonly InstalledMcpServer[],
): { group?: InstalledPluginGroup; server?: InstalledMcpServer } {
  if (plugin.connector?.endpoint) {
    const server = resolveRemoteMcpServer(servers, plugin.connector.catalogId, plugin.connector.endpoint);
    return { server };
  }
  const identity = plugin.installationIdentity;
  if (!identity) return {};
  const group = groups.find((item): item is InstalledPluginGroup => item.kind === 'plugin' && item.key === identity.key)
    ?? groups.find((item): item is InstalledPluginGroup => item.kind === 'plugin' && matchesPluginInstallation(item.origin, identity, plugin.id));
  return { group };
}
