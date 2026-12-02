'use client';

import { useEffect, useState } from 'react';
import type { PluginCatalogEntry } from '@/packages/contracts/plugin';
import styles from './PluginMarketManager.module.css';

export default function PluginCardIcon({ plugin }: { plugin: PluginCatalogEntry }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [plugin.id]);
  const label = plugin.connector ? plugin.displayName : plugin.name;
  const initial = label.trim().slice(0, 1).toLocaleUpperCase() || 'P';
  return (
    <span className={styles.logo} aria-label={`${label} 图标`}>
      {plugin.iconUrl && !failed ? <img src={plugin.iconUrl} alt="" loading="lazy" onError={() => setFailed(true)} /> : <span aria-hidden="true">{initial}</span>}
    </span>
  );
}
