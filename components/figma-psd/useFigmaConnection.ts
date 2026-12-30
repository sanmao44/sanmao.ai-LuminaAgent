import { useEffect, useRef, useState } from 'react';
import { connectionWriter, recallConnection } from '@/lib/figma-psd/connection';

/** Opt-in persists at edit time, independent of the network and conversion lifecycle. */
export function useFigmaConnection() {
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showAuth, setShowAuth] = useState(true);
  const [saving, setSaving] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [write] = useState(connectionWriter);
  const edited = useRef(false);

  useEffect(() => {
    let live = true;
    void recallConnection().then(value => {
      if (live && !edited.current && value) {
        setToken(value); setSaved(true); setRemember(true); setShowAuth(false);
      }
    }).catch(() => {
      if (live && !edited.current) setStorageError('无法读取本地授权。请检查浏览器的网站数据设置，或仅本次使用。');
    });
    return () => { live = false; };
  }, []);

  function update(value: string, persist: boolean) {
    edited.current = true;
    setToken(value); setRemember(persist); setShowAuth(true);
    if (!persist && !remember && !saved) return;
    const requested = persist ? value.trim() : '';
    setSaving(true); setStorageError('');
    void write(requested).then(current => {
      if (!current) return;
      setSaving(false); setSaved(!!requested);
    }).catch(() => {
      setSaving(false);
      setStorageError(requested ? '保存失败，旧记录可能仍在。请允许浏览器保存网站数据，再重新勾选。'
        : '未能删除已存令牌，请在浏览器中清除此工具的网站数据。');
    });
  }
  return { token, remember, saved, showAuth, setShowAuth, saving, storageError, update };
}
