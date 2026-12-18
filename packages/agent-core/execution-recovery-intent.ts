const searchRecoveryClause = /^(?:(?:请(?:你)?|麻烦(?:你)?|帮我|帮忙|直接|现在|先)\s*)*(?:(?:按(?:照)?|根据|基于)[^，,。！？?!;；]{0,40})?\s*(?:再|重新|再次|重复|重)(?:搜索|搜(?:索|一下|一遍)?|查(?:询|找|证|看|一下|一遍)?|核实|核验|复核|验证|检索)/iu;
const projectRecoveryClause = /^(?:(?:请(?:你)?|麻烦(?:你)?|帮我|帮忙|直接|现在|先)\s*)*(?:(?:按(?:照)?|根据|基于)[^，,。！？?!;；]{0,48})?\s*(?:(?:再|重新|复)?(?:修复|修好|修正|改正|重写|重做|复跑|重跑|回归测试|测试|跑(?:一下|一遍)?测试|运行|执行|构建|编译|验证))/iu;
const projectRecoveryContext = /(?:代码|项目|仓库|源码|源文件|报错|错误|测试|用例|构建|编译|bug|error|test|build|code|repo)/iu;

const normalize = (value: string) => value.replace(/\s+/gu, ' ').trim();

function explicitRecoveryClauses(input: string) {
  return normalize(String(input || '')).split(/[，,。！？?!；;\n]+/u).map(clause => clause.trim()).filter(Boolean);
}

/** An explicit retry or verification instruction inside a correction turn. */
export function hasExplicitSearchRecoveryRequest(input: string) {
  return explicitRecoveryClauses(input).some(clause => searchRecoveryClause.test(clause));
}

/** An explicit local repair or retest instruction grounded in project evidence. */
export function hasExplicitProjectRecoveryRequest(input: string) {
  const text = normalize(String(input || ''));
  return projectRecoveryContext.test(text)
    && explicitRecoveryClauses(text).some(clause => projectRecoveryClause.test(clause));
}

export function extractSearchRecoveryClause(input: string) {
  return explicitRecoveryClauses(input).find(clause => searchRecoveryClause.test(clause)) || '';
}
