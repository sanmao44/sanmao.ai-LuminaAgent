'use client';

import { useId } from 'react';
import { PS2AE_PRESETS, type Ps2AeMode, type Ps2AeSettings } from '@/packages/contracts/ps2ae-motion';
import WorkspaceIcon, { type WorkspaceIconName } from '@/components/WorkspaceIcon';
import styles from './settings.module.css';

const presets: { id: Ps2AeMode; label: string; hint: string; icon: WorkspaceIconName }[] = [
  { id: 'motion', label: '动画制作', hint: '保留部件组合、剪贴关系和简单矢量路径', icon: 'video' },
  { id: 'detail', label: '精细分层', hint: '尽量保留原生图层、原名和嵌套结构', icon: 'grid' },
  { id: 'fidelity', label: '画面保真', hint: '合并复杂效果，集中整理文字', icon: 'image' },
];
const flags: [Exclude<keyof Ps2AeSettings, 'mode'>, string][] = [
  ['keepHidden', '保留隐藏素材'],
  ['keepText', '文字留在所属组'],
  ['keepClips', '保留剪贴关系'],
  ['dualText', '为特效文字保留隐藏字稿'],
  ['keepNames', '保留图层原名'],
  ['splitMasks', '把可拆的像素蒙版转为独立遮罩'],
];

export default function Ps2AeSettingsPanel({ value, onChange, disabled, compact }: {
  value: Ps2AeSettings;
  onChange: (next: Ps2AeSettings) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const name = useId();
  const preset = PS2AE_PRESETS[value.mode];
  const customized = flags.some(([key]) => value[key] !== preset[key]);
  return (
    <fieldset className={styles.settings} disabled={disabled}>
      <legend>分层方式</legend>
      <div className={compact ? styles.compact : styles.modes}>
        {presets.map(p => <label key={p.id} className={styles.mode} data-selected={value.mode === p.id}>
          <input type="radio" name={name} value={p.id} checked={value.mode === p.id} onChange={() => onChange(PS2AE_PRESETS[p.id])} />
          {!compact && <WorkspaceIcon name={p.icon} size={19} />}
          <span>{p.label}{!compact && <small>{p.hint}</small>}</span>
          {!compact && <i>{value.mode === p.id && <WorkspaceIcon name="check" size={13} />}</i>}
        </label>)}
      </div>
      {compact && <div className={styles.hint}>{presets.find(p => p.id === value.mode)?.hint}</div>}
      <details className={styles.advanced}>
        <summary><WorkspaceIcon name="adjust" size={16} />分层选项{customized && <b>已调整</b>}<WorkspaceIcon name="chevron" size={15} /></summary>
        <div className={styles.options}>
          {flags.map(([key, label]) => <label key={key}>
            <input type="checkbox" checked={value[key]} onChange={e => onChange({ ...value, [key]: e.target.checked })} />
            {label}
          </label>)}
          <div className={styles.hint}>像素蒙版默认随画面保留。要让照片在相框里移动，可将蒙版拆出。成品会包含被遮住的原图。</div>
          {customized && <button type="button" onClick={() => onChange(preset)}>恢复本模式默认值</button>}
        </div>
      </details>
      {value.splitMasks && <div className={styles.warning}>将拆出所有符合条件的蒙版，副本包含被遮住的原图。</div>}
      {!value.keepHidden && <div className={styles.warning}>副本清理普通隐藏层，保留隐藏画板。</div>}
    </fieldset>
  );
}
