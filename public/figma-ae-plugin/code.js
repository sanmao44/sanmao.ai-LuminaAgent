// Local read-only Figma development plugin. No network calls, credentials or document mutations.
figma.showUI(__html__, { width: 410, height: 430, themeColors: true });
let running = false;
function selection() { return figma.currentPage.selection.filter(node => node.visible && typeof node.exportAsync === 'function'); }
function sendSelection() { const nodes = selection(); figma.ui.postMessage({ kind: 'selection', count: nodes.length }); }
figma.on('selectionchange', sendSelection);
async function exportBoard(node) {
  const svg = svgOutlineText => node.exportAsync({ format: 'SVG_STRING', contentsOnly: true, useAbsoluteBounds: true, svgIdAttribute: true, svgOutlineText });
  const live = await svg(false);
  if (live.length > 48 * 1024 * 1024) throw Error('画板超过 48 MB，请缩小所选范围。');
  if (!/<text(?:\s|>)/i.test(live)) return { live, outline: '', styles: [], name: node.name };
  const outline = await svg(true).catch(() => '');
  const styles = [];
  try {
    const response = await node.exportAsync({ format: 'JSON_REST_V1' });
    function visit(child) {
      if (!child || child.visible === false || child.opacity === 0) return;
      if (child.type === 'TEXT' && child.name && child.characters && child.style) {
        const style = child.style;
        styles.push({ name: child.name, value: child.characters, font: style.fontPostScriptName || '', leading: style.lineHeightPx || 0, align: style.textAlignHorizontal || '',
          mixed: (child.characterStyleOverrides || []).some(x => x !== 0) });
      }
      (child.children || []).forEach(visit);
    }
    visit(response.document || (response.nodes && response.nodes[node.id] && response.nodes[node.id].document));
  } catch (_) { /* The SVG itself is still editable when JSON export is unavailable. */ }
  return { live, outline: outline.length <= 48 * 1024 * 1024 ? outline : '', styles, name: node.name };
}
figma.ui.onmessage = async message => {
  if (message.kind === 'ready') { sendSelection(); return; }
  if (running || message.kind !== 'export') return;
  const nodes = selection();
  if (!nodes.length || nodes.length > 48) { sendSelection(); return; }
  running = true;
  try {
    for (let index = 0; index < nodes.length; index++) {
      figma.ui.postMessage({ kind: 'progress', index: index + 1, total: nodes.length });
      try {
        const art = await exportBoard(nodes[index]);
        figma.ui.postMessage({ kind: 'board', index: index + 1, art });
      } catch (error) { figma.ui.postMessage({ kind: 'failure', message: '第 ' + (index + 1) + ' 个画板：' + String(error.message || error) }); }
    }
  } finally { running = false; figma.ui.postMessage({ kind: 'done' }); }
};
