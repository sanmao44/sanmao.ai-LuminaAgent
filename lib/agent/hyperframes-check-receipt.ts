const checkSections = ['lint', 'runtime', 'layout', 'motion', 'contrast', 'craft', 'audio'] as const;

/** CLI findings can embed the user's text. Project only the pinned JSON envelope's counters. */
export function hyperframesCheckReceipt(stdout: string, command: 'lint' | 'check') {
  const isCount = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
  try {
    const report = JSON.parse(stdout) as Record<string, unknown>;
    if (typeof report.ok !== 'boolean') return null;
    if (command === 'check' && typeof report.browserSkipped !== 'boolean') return null;
    const sections = command === 'lint' ? ['lint'] as const : checkSections;
    const summary: string[] = [];
    let hasErrors = false;
    for (const section of sections) {
      const result = command === 'lint' ? report : report[section] as { errorCount?: unknown; warningCount?: unknown } | undefined;
      if (!isCount(result?.errorCount) || !isCount(result?.warningCount)) return null;
      hasErrors ||= Number(result?.errorCount) > 0;
      summary.push(`${section}: ${result?.errorCount} 个错误，${result?.warningCount} 个警告`);
    }
    const browserSkipped = report.browserSkipped === true;
    if (command === 'check') summary.unshift(browserSkipped ? '浏览器校验未运行' : '浏览器校验已运行');
    return { ok: report.ok && !hasErrors && !browserSkipped, summary: summary.join('\n') };
  } catch { return null; }
}

export function hyperframesRenderProgress(stdout: string) {
  const prefix = '@hf-progress ';
  for (const line of stdout.split(/\r?\n/).reverse()) {
    if (!line.startsWith(prefix)) continue;
    try {
      const progress = JSON.parse(line.slice(prefix.length)) as { pct?: unknown };
      if (typeof progress?.pct === 'number' && Number.isInteger(progress.pct) && progress.pct >= 0 && progress.pct <= 100) {
        return `渲染进度：${progress.pct}%`;
      }
    } catch { /* Partial output is not progress evidence. */ }
  }
  return '';
}
