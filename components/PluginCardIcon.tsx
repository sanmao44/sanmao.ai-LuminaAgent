'use client';

import WorkspaceIcon from "@/components/WorkspaceIcon";
import { useEffect, useState } from 'react';
import styles from './PluginMarketManager.module.css';

type PluginCardIconSource = { id: string; name: string; displayName: string; iconUrl?: string; connector?: { kind: 'mcp-catalog' } };

export default function PluginCardIcon({ plugin }: { plugin: PluginCardIconSource }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [plugin.id]);
  const label = plugin.connector ? plugin.displayName : plugin.name;
  return (
    <span className={styles.logo} role="img" aria-label={`${label} 图标`}>
      {plugin.iconUrl && !failed ? <img src={plugin.iconUrl} alt="" loading="lazy" onError={() => setFailed(true)} /> : <WorkspaceIcon name={plugin.connector ? "mcp" : "plugin"} size={23} />}
    </span>
  );
}
