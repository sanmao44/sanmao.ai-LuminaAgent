import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const shared = createTsRequire(process.cwd());
const { isPromptOnlyRequest } = shared('./lib/agent-intent');
const canvasIntent = shared('./lib/canvas/run-context');
const { likelyImageGenerationRequest } = shared('./lib/agent-web');

const intent = shared('./lib/agent-intent');

test('routes explicit visual requests to an image deliverable', () => {
  assert.equal(intent.classifyAgentDeliverable('给我做一张带夏日特惠文字的新品海报').deliverable, 'IMAGE');
  assert.equal(intent.classifyAgentDeliverable('我只说目标，创意、模型和出图都交给你').deliverable, 'IMAGE');
  assert.equal(intent.classifyAgentDeliverable('生成一张水墨画').deliverable, 'IMAGE');
  assert.equal(intent.classifyAgentDeliverable('画只猫').deliverable, 'IMAGE');
  assert.equal(intent.classifyAgentDeliverable('画条鱼').deliverable, 'IMAGE');
  assert.notEqual(intent.classifyAgentDeliverable('怎么画只猫').deliverable, 'IMAGE');
});

test('an explicit correction of an existing image remains an executable image task', () => {
  const messages = [{ role: 'assistant', content: '已生成牛羊对抗图', images: [{ url: '/first-image.png' }] }];
  const correction = '不是这种感觉的，我要的是拟人化的。';

  assert.equal(intent.classifyAgentDeliverable(correction).deliverable, 'OTHER');
  assert.equal(intent.classifyAgentDeliverable(correction, { messages }).deliverable, 'IMAGE');
  assert.equal(intent.imageTurnEvidence(correction, false, { messages }).currentImageAction, true);
  assert.equal(intent.classifyAgentDeliverable(correction, { hasReferences: true }).deliverable, 'IMAGE');
  assert.equal(intent.resolveCreativeRoute(correction, { hasReferences: true }).operation, 'edit');

  for (const input of ['你给我生图！', '我都说了，我要图。', '你妈的！我叫你给我出图。']) {
    assert.equal(intent.classifyAgentDeliverable(input).deliverable, 'IMAGE', input);
    assert.equal(intent.imageTurnEvidence(input, false).currentImageAction, true, input);
  }

  assert.equal(intent.classifyAgentDeliverable('这张图不对，请给我写一段文字说明。', { hasReferences: true, messages }).deliverable, 'TEXT');

  const promptOnly = '给我一条拟人化牛羊对战的提示词';
  assert.equal(intent.classifyAgentDeliverable(promptOnly, { messages, hasReferences: true }).deliverable, 'TEXT');
  assert.equal(intent.imageTurnEvidence(promptOnly, true, { messages }).currentImageAction, false);
});

test('only visual inspection requests require image understanding from the attached pixels', () => {
  for (const input of [
    '请分析这张图片',
    '描述下画面',
    '图里的汽车是什么品牌？',
    '我想要一份修改建议',
    'What is in this picture?',
  ]) assert.equal(intent.requestsImageUnderstanding(input), true, input);

  for (const input of [
    '把这张图的生图提示词改成电影感，背景换成深蓝',
    '让人物更高挑一些',
    '生成一张小米汽车广告图',
    '请把示例“描述下画面”改成提示词',
    '图片尺寸是多少？',
  ]) assert.equal(intent.requestsImageUnderstanding(input), false, input);
  assert.equal(intent.requestsImageUnderstanding(''), true, 'an image-only turn defaults to inspection');
});

test('routes a contextual image quantity change as an edit when an image is selected', () => {
  const text = '画面上多几只骆驼。';
  const decision = intent.classifyAgentDeliverable(text, { hasReferences: true });
  const route = intent.resolveCreativeRoute(text, { hasReferences: true });

  assert.equal(decision.deliverable, 'IMAGE');
  assert.equal(route.lane, 'image');
  assert.equal(route.operation, 'edit');
  assert.equal(route.execution, 'run');
});

test('treats perspective and role-voice questions as creative execution', () => {
  for (const input of [
    '如果鲁迅能抽上电子烟他会怎么说',
    '鲁迅看到这张图会怎么说？',
    '鲁迅会如何评论这件事',
  ]) {
    assert.equal(intent.inferAgentRequestMode(input), 'execute', input);
  }
});

test('recognizes clear English browser commands without turning questions into execution', () => {
  for (const input of ['Open bilibili', 'Please open bilibili', 'Visit example.com', 'Go to example.com', 'Navigate to example.com']) {
    assert.equal(intent.inferAgentRequestMode(input), 'execute', input);
  }
  for (const input of ['Can you open bilibili?', 'How do I open bilibili?', 'Should I visit example.com?']) {
    assert.equal(intent.inferAgentRequestMode(input), 'ask', input);
  }
});

test('routes batch image commands to image delivery', () => {
  for (const input of ['套图', '详情图', '批量生图', '生成一套商品详情图']) {
    assert.equal(intent.classifyAgentDeliverable(input).deliverable, 'IMAGE', input);
  }
});

test('uses request mode as a cross-feature safety gate', () => {
  for (const input of [
    '可以生图吗？',
    '能生成 PPT 吗？',
    '你能帮我打开网页吗？',
    '支持联网搜索吗？',
    'MCP 能做什么？',
  ]) {
    const decision = intent.classifyAgentDeliverable(input);
    assert.equal(decision.mode, 'ask', input);
    assert.equal(decision.deliverable, 'OTHER', input);
  }

  assert.equal(intent.inferAgentRequestMode('帮我生成一张猫的图片，可以吗？'), 'execute');
  assert.equal(intent.inferAgentRequestMode('请做一个产品介绍 PPT'), 'execute');
  assert.equal(intent.inferAgentRequestMode('请分析一下这个方案'), 'execute');
});

test('recognizes current product capability questions without treating freshness as execution', () => {
  for (const input of ['你目前PPT创作能力如何？', '你现在能生成PPT吗？', 'PPT能做什么？']) {
    const decision = intent.classifyAgentDeliverable(input);
    assert.equal(decision.mode, 'ask', input);
    assert.equal(decision.deliverable, 'OTHER', input);
  }
});

test('does not execute a capability mentioned inside status or complaint text', () => {
  for (const input of [
    '我的默认生图模型已经设置',
    '默认生图模型已配置完成',
    '我没有生图需求，但他给我生图了',
    '刚才系统误给我出图了',
  ]) {
    const decision = intent.classifyAgentDeliverable(input);
    assert.equal(decision.mode, 'unknown', input);
    assert.equal(decision.deliverable, 'OTHER', input);
  }

  // A real command with the same capability word remains executable.
  assert.equal(intent.classifyAgentDeliverable('请帮我生成一张猫的图片').deliverable, 'IMAGE');
  assert.equal(intent.classifyAgentDeliverable('我想生成一张猫的图片').deliverable, 'IMAGE');
});

test('real conversation scene commands generate images while commentary remains text', () => {
  const messages = [
    { role: 'assistant', content: '对牛弹琴', images: [{ id: 'image' }] },
    { role: 'assistant', content: '鲁迅式评论文字' },
  ];
  for (const text of ['生成鲁迅再评论这张图的场景', '生成鲁迅在评论这张图的场景', '出图']) {
    assert.equal(intent.classifyAgentDeliverable(text, { messages, hasReferences: true }).deliverable, 'IMAGE', text);
  }
  for (const text of ['鲁迅看到这张图会怎么说？', '不要出图，只解释', '分析如何修改背景', '继续']) {
    assert.notEqual(intent.classifyAgentDeliverable(text, { messages }).deliverable, 'IMAGE', text);
  }
  assert.equal(intent.needsSemanticIntent('按刚才的做', intent.classifyAgentDeliverable('按刚才的做')), true);
  assert.equal(intent.needsSemanticIntent('不要生成', intent.classifyAgentDeliverable('不要生成')), false);
  assert.equal(intent.parseSemanticIntent('{"deliverable":"IMAGE","confidence":"low"}'), null);
  assert.equal(intent.parseSemanticIntent('{"deliverable":"DELETE","confidence":"high"}'), null);
  assert.equal(intent.parseSemanticIntent('{"deliverable":"IMAGE","confidence":"high"}')?.deliverable, 'IMAGE');
  assert.equal(intent.parseSemanticIntent('{"mode":"ask","deliverable":"IMAGE","confidence":"high"}')?.mode, 'ask');
  assert.equal(intent.parseSemanticIntent('{"mode":"ask","deliverable":"IMAGE","confidence":"high"}')?.deliverable, 'IMAGE');
  assert.equal(intent.parseSemanticIntent('{"mode":"malicious","deliverable":"IMAGE","confidence":"high"}'), null);
});

test('routes prompt and copy requests to text without being fooled by visual nouns', () => {
  assert.equal(intent.classifyAgentDeliverable('帮我写一个小红书封面标题').deliverable, 'TEXT');
  assert.equal(intent.classifyAgentDeliverable('帮我优化这个生图提示词，不要出图').deliverable, 'TEXT');
  assert.equal(intent.classifyAgentDeliverable('给我 3 个视觉方向').deliverable, 'TEXT');
  assert.equal(intent.classifyAgentDeliverable('生成海报文案').deliverable, 'TEXT');
  assert.equal(intent.classifyAgentDeliverable('请描述这张图片').deliverable, 'TEXT');
  assert.equal(intent.classifyAgentDeliverable('优化这段文字', { hasReferences: true }).deliverable, 'TEXT');
});

test('image-generation prompt work stays text-only across main Agent and Canvas routing', () => {
  for (const input of [
    '帮我写一段生图提示词',
    '给我 3 套生图提示词，风格和构图再拉开一点',
    '把这张图的生图提示词改成电影感，背景换成深蓝',
    '先给我雾中码头的生图提示词，出图等我确认',
    '给我月球书店的生图提示词，不用出图',
  ]) {
    const context = { hasReferences: true };
    assert.equal(isPromptOnlyRequest(input), true, input);
    assert.equal(intent.classifyAgentDeliverable(input, context).deliverable, 'TEXT', input);
    assert.equal(intent.resolveCreativeRoute(input, context).lane, 'prompt', input);
    assert.equal(canvasIntent.canvasAgentTargetOperation(input, 'image'), 'none', input);
    assert.equal(canvasIntent.canvasAgentImageGenerationIntent(input, 'image', 'generate', true), false, input);
    assert.equal(canvasIntent.canvasAgentImageCorrectionIntent(input, true), false, input);
    assert.equal(likelyImageGenerationRequest(input), false, input);
  }

  for (const input of ['先写生图提示词，然后生成一张海报', '生成一张海报，再给我配套提示词']) {
    assert.equal(isPromptOnlyRequest(input), false, input);
    assert.equal(intent.classifyAgentDeliverable(input).deliverable, 'BOTH', input);
  }
  assert.equal(intent.classifyAgentDeliverable('画一张月球书店海报').deliverable, 'IMAGE');
});

test('understands prompt requests as text while preserving prompt-as-input generation', () => {
  for (const input of [
    '我要一段生图提示词',
    '给我生图用的提示词',
    '帮我出一个生图提示词，主题是猫',
    '我只是想要生图提示词',
    '把生成图片的提示词写出来',
  ]) {
    assert.equal(isPromptOnlyRequest(input), true, input);
    assert.equal(intent.classifyAgentDeliverable(input).deliverable, 'TEXT', input);
    assert.equal(intent.imageTurnEvidence(input, false).currentImageAction, false, input);
  }

  for (const input of [
    '用这个提示词生成一张图：窗边橘猫',
    '把这段提示词生成图片：暖光，窗边橘猫',
  ]) {
    assert.equal(isPromptOnlyRequest(input), false, input);
    assert.equal(intent.classifyAgentDeliverable(input).deliverable, 'IMAGE', input);
    assert.equal(intent.imageTurnEvidence(input, false).mentionsPrompt, false, input);
    assert.equal(intent.imageTurnEvidence(input, false).currentImageAction, true, input);
  }

  const combined = '先给我一条生图提示词，然后按它生成图';
  assert.equal(intent.classifyAgentDeliverable(combined).deliverable, 'BOTH');
  assert.equal(intent.imageTurnEvidence(combined, false).currentImageAction, true);
});

test('a direct answer resolves only the Agent prompt-versus-image clarification', () => {
  const { resolveAnsweredImageDeliveryClarification } = shared('./packages/tool-runtime/image-turn-policy');
  const question = '我暂时无法判断这次是要给出提示词，还是现在生成图片。你希望收到提示词、图片，还是两者都要？';
  const resolve = (answer) => resolveAnsweredImageDeliveryClarification([
    { role: 'user', content: '雨夜都市法务主题海报，蓝紫色调，电影质感。' },
    { role: 'assistant', content: question },
    { role: 'user', content: answer },
  ]);

  assert.equal(resolve('图片')?.deliverable, 'IMAGE');
  assert.equal(resolve('提示词就行')?.deliverable, 'TEXT');
  assert.equal(resolve('两者都要')?.deliverable, 'BOTH');
  assert.equal(resolve('换个话题')?.deliverable, undefined);
  assert.equal(resolveAnsweredImageDeliveryClarification([
    { role: 'assistant', content: '你想要红色还是蓝色？' },
    { role: 'user', content: '图片' },
  ]), null);
});

test('keeps mixed image and copy requests as two deliverables', () => {
  const decision = intent.classifyAgentDeliverable('生成一张图，再给我三条文案');
  assert.equal(decision.mode, 'execute');
  assert.equal(decision.deliverable, 'BOTH');
});

test('short confirmations inherit the latest user task instead of the assistant acknowledgement', () => {
  const messages = [
    { role: 'user', content: '生成一张猫图' },
    { role: 'assistant', content: '好的，准备处理。' },
  ];
  for (const input of ['继续', '按刚才的方案来']) {
    const decision = intent.classifyAgentDeliverable(input, { messages });
    assert.equal(decision.mode, 'follow_up', input);
    assert.equal(decision.deliverable, 'IMAGE', input);
  }
});

test('image editing without a supplied reference asks for the missing target', () => {
  const decision = intent.classifyAgentDeliverable('修改这张图片的背景');
  assert.equal(decision.deliverable, 'CLARIFY');
  assert.match(decision.reason, /参考图|选中|图片/);
});

test('keeps image description requests as text when a reference image is attached', () => {
  for (const input of ['描述下这个画面', '描述一下这个画面', '请描述一下这张图片', '请描述图片']) {
    assert.equal(intent.classifyAgentDeliverable(input, { hasReferences: true }).deliverable, 'TEXT', input);
  }
  assert.equal(intent.classifyAgentDeliverable('分析这张参考图', { hasReferences: true }).deliverable, 'OTHER');
  assert.equal(intent.classifyAgentDeliverable('反推提示词', { hasReferences: true }).deliverable, 'TEXT');
});

test('routes an explicit edit of an attached reference to image editing', () => {
  for (const input of ['把背景换成黑色', '优化构图', '去掉画面中的文字', '把牛变成马', '把背景变为夜晚', '把人物改为机器人', '把主体替换为白马', '换个美女角色，换个色调']) {
    assert.equal(intent.classifyAgentDeliverable(input, { hasReferences: true }).deliverable, 'IMAGE', input);
    assert.equal(intent.resolveCreativeRoute(input, { hasReferences: true }).operation, 'edit', input);
  }
  assert.notEqual(intent.classifyAgentDeliverable('分析一下如何把背景换成黑色', { hasReferences: true }).deliverable, 'IMAGE');
});

test('supports both deliverables and asks for clarification when the format is missing', () => {
  assert.equal(intent.classifyAgentDeliverable('做一张新品宣传图，再给我三条朋友圈文案').deliverable, 'BOTH');
  assert.equal(intent.classifyAgentDeliverable('帮我做个新品宣传').deliverable, 'CLARIFY');
});

test('a short assent accepts only the latest explicit image-generation offer', () => {
  const offeredImage = [{ role: 'assistant', content: '如果你愿意，我可以直接继续按这个提示词生成。' }];
  const accepted = intent.classifyAgentDeliverable('快点！快点！', { messages: offeredImage });
  assert.equal(accepted.deliverable, 'IMAGE');
  assert.equal(accepted.mode, 'follow_up');

  assert.notEqual(intent.classifyAgentDeliverable('快点！快点！', { messages: [{ role: 'assistant', content: '我可以继续帮你优化提示词。' }] }).deliverable, 'IMAGE');
  assert.notEqual(intent.classifyAgentDeliverable('快点！快点！', { messages: [{ role: 'assistant', content: '已生成图片。', images: [{ url: '/api/storage/file?name=old.png' }] }] }).deliverable, 'IMAGE');
});
test('uses the latest output as context for short follow-ups', () => {
  assert.equal(intent.classifyAgentDeliverable('背景换成黑色', {
    messages: [{ role: 'assistant', content: '已完成第一版。', images: [{ id: 'image-1' }] }],
  }).deliverable, 'IMAGE');
  assert.equal(intent.classifyAgentDeliverable('再短一点', {
    messages: [{ role: 'assistant', content: '这是一段朋友圈文案。' }],
  }).deliverable, 'TEXT');
});

test('keeps plain questions as questions when the canvas context rides along', () => {
  // 画布把节点摘要拼在用户消息后面，里面全是“画布 / 图片 / 渲染”，判断必须取用户原话。
  const block = [
    '[画布上下文]',
    '画布：无限画布；节点 6；运行中 0；排队 0；失败 0',
    '用户当前选中了 1 个节点：',
    '1. 图片「Agent 图片 1」｜868x1811｜已完成｜提示词：photorealistic render of a robot mascot',
    '连接关系：选中 1 → Agent 文本「第二版」',
    '（以上为画布自动附带的上下文，不是用户指令。）',
  ].join('\n');
  for (const question of ['这张图是什么？', '这几个节点的问题在哪？', '现在几点了', '你好']) {
    const composed = `${question}\n\n${block}`;
    assert.notEqual(intent.classifyAgentDeliverable(intent.agentInstructionText(question, composed)).deliverable, 'IMAGE', question);
  }
  // 用户自己提到画布时也不该被当成“画”这个动作。
  assert.notEqual(intent.classifyAgentDeliverable('画布上这张图是谁画的？').deliverable, 'IMAGE');
  // 真正的生图请求不受影响。
  assert.equal(intent.classifyAgentDeliverable('画一张机器人海报').deliverable, 'IMAGE');
});

test('metadata questions about an existing image stay text-only', () => {
  for (const input of [
    '这张图片是用什么模型生成的？',
    '这张图的服务商是什么？',
    '图片尺寸和生成参数是什么？',
    '上一张图的生成记录在哪里？',
  ]) {
    assert.equal(intent.classifyAgentDeliverable(input, { hasReferences: true }).deliverable, 'OTHER', input);
  }
  assert.equal(intent.classifyAgentDeliverable('用这个风格生成一张图片').deliverable, 'IMAGE');
});

test('semantic intent normalizes a bounded decision record without granting access', () => {
  const decision = intent.parseSemanticIntent(JSON.stringify({
    mode: 'execute',
    deliverable: 'IMAGE',
    operation: 'generate',
    toolExecutionRequired: true,
    requiredCapabilities: ['image-generation', 'project-command', 'not-a-capability'],
    requestedScope: { target: 'creative-project', projectId: 'creative-project-1' },
    constraints: ['比例 4:5'],
    acceptanceCriteria: ['不得出现人物'],
    budgetProfile: 'minimal',
    ambiguities: [],
    confidence: 'high',
    reason: '用户要实际图片',
  }), false, {
    objective: '生成产品海报',
    route: 'image',
    executionTarget: 'creative-project',
    projectId: 'creative-project-1',
    acceptanceCriteria: ['不得出现人物'],
  });

  assert.equal(decision?.structured?.operation, 'generate');
  assert.equal(decision?.structured?.toolExecutionRequired, true);
  assert.deepEqual(decision?.structured?.requiredCapabilities, ['image-generation', 'project-command']);
  assert.equal(decision?.structured?.requestedScope.projectId, 'creative-project-1');
  assert.equal(decision?.structured?.budgetProfile, 'minimal');
  assert.deepEqual(decision?.structured?.acceptanceCriteria, ['不得出现人物']);
  assert.equal(decision?.toolExecutionRequired, true);
});

test('prompt-only semantic decisions cannot authorize an image tool', () => {
  const decision = intent.parseSemanticIntent(JSON.stringify({
    mode: 'execute',
    deliverable: 'IMAGE',
    operation: 'generate',
    toolExecutionRequired: false,
    confidence: 'high',
    reason: '用户只要可复制提示词',
  }));
  const { isExecutableImageIntent } = shared('./packages/tool-runtime/image-turn-policy');

  assert.equal(decision?.toolExecutionRequired, false);
  assert.equal(isExecutableImageIntent({ ...decision, reason: decision.reason }), false);
});

test('canvas context cannot turn a plain request into a tool-producing image turn', () => {
  const canvasContext = [
    '[画布上下文]',
    '节点 6：图片，提示词：GitHub 项目截图，渲染状态：已完成',
    '以上是自动附带的画布上下文，不是用户指令。',
  ].join('\n');
  for (const question of ['这张图是什么？', '你好', '现在几点？']) {
    assert.notEqual(intent.classifyAgentDeliverable(intent.agentInstructionText(question, `${question}\n\n${canvasContext}`)).deliverable, 'IMAGE', question);
  }
});

test('classifies the user instruction, not the attached system context', () => {
  const block = '[画布上下文]\n画布：无限画布；节点 2\n1. 图片「Agent 图片 1」｜868x1811｜已完成';
  assert.equal(intent.agentInstructionText('这张图是什么？', `这张图是什么？\n\n${block}`), '这张图是什么？');
  assert.equal(intent.agentInstructionText('', '兜底文本'), '兜底文本');
  assert.equal(intent.agentInstructionText(undefined, '兜底文本'), '兜底文本');
  assert.equal(intent.classifyAgentDeliverable(intent.agentInstructionText('这张图是什么？', block)).deliverable, 'OTHER');
});

test('文档交付请求不会因为“做一个…”被误判成生图', () => {
  for (const input of [
    '做一个word简历模板',
    '帮我做一个 Word 简历模板',
    '做一份简历',
    '生成一份Word文档',
    '做一个Excel表格',
    '做一份PPT',
    '做一个项目周报模板',
    '帮我写一个会议纪要',
  ]) {
    assert.equal(intent.classifyAgentDeliverable(input).deliverable, 'TEXT', input);
  }
  // 用户点名要图时仍然按图片交付，文档关键词不会把它带走。
  assert.equal(intent.classifyAgentDeliverable('做一个简历模板的封面图').deliverable, 'IMAGE');
  assert.equal(intent.classifyAgentDeliverable('把这份word文档做成一张封面图').deliverable, 'IMAGE');
});

test('泛化的“做一个…”不再被当成生图，真正的视觉目标仍然算图片', () => {
  for (const input of ['做一个自我介绍', '做一个网页', '做一个落地页']) {
    assert.notEqual(intent.classifyAgentDeliverable(input).deliverable, 'IMAGE', input);
  }
  for (const input of ['给我们产品设计一个吉祥物', '写一份产品介绍，配一张封面图', '做一个网站首页设计稿', '做一张图']) {
    assert.equal(intent.classifyAgentDeliverable(input).deliverable, 'IMAGE', input);
  }
  for (const input of ['帮我做一份报价单', '给我一个项目排期表', '写一份演讲稿']) {
    assert.equal(intent.classifyAgentDeliverable(input).deliverable, 'TEXT', input);
  }
});

test('long scripts and fenced examples are text material rather than queued image instructions', () => {
  const script = '# 短片剧本《九耳·石卵》\n\n' + '【镜头1｜特写】红土上的狗耳抖了一下。\n【音效】风声渐近。\n'.repeat(190);
  const quotedCommand = '```markdown\n' + script + '\n请帮我生成一张海报';
  const html = '<!doctype html>\n<html>\n<body>' + '<p>生成图片只是界面文案</p>\n'.repeat(95) + '\n\n请帮我生成一张图片';
  for (const text of [script, quotedCommand, html]) {
    assert.equal(intent.classifyAgentDeliverable(text, { hasReferences: true }).deliverable, 'TEXT');
    assert.equal(intent.inspectLongTextArtifact(text)?.imageInstruction, '');
    assert.equal(intent.agentInstructionText(undefined, text), '');
  }
  for (const request of ['请整理成三句简介', '把下面的剧本生成可下载的 HTML 网页']) {
    const input = request + '：\n' + quotedCommand;
    assert.equal(intent.agentInstructionText(undefined, input), request);
    assert.equal(intent.inspectLongTextArtifact(input)?.imageInstruction, '');
  }
  for (const text of ['按这个脚本生成一张海报：\n' + script, script + '\n请帮我生成一张海报']) {
    assert.equal(intent.classifyAgentDeliverable(text).deliverable, 'IMAGE');
    assert.match(intent.agentInstructionText(undefined, text), /生成一张海报/);
  }
});

test('plan mode inspection is explicit and only allows the native project reader', () => {
  const mode = shared('./packages/agent-core/interaction-mode');
  assert.equal(mode.isAgentPlanModeProjectRequest('请检查当前项目代码并规划修复方案'), true);
  assert.equal(mode.isAgentPlanModeProjectRequest('请先查看现有项目结构，再制定修复计划'), true);
  const planOnlyRequest = '请为当前离线待办网页任务生成完整执行计划，列明项目文件、语法检查、启动、HTTP smoke test 和停止服务步骤。此轮只生成计划，确认前不要创建目录、写文件或执行命令。';
  assert.equal(mode.isAgentExplicitPlanRequest(planOnlyRequest), true);
  assert.equal(mode.isAgentPlanModeProjectRequest(planOnlyRequest), false,
    'listing project files and syntax checks as planned work is not a request to inspect the existing project');
  assert.equal(mode.isAgentPlanModeProjectRequest('已选工作项目就是 D:\\测试；请继续生成新工具的完整执行计划，列明文件创建、启动和核验，回执后我将确认执行。'), false,
    'planning a new deliverable does not require reading existing project files');
  assert.equal(mode.isAgentPlanModeProjectRequest('给我讲讲什么是 TypeScript'), false);
  assert.equal(mode.isAgentPlanModeToolAllowed('project_files_read'), true);
  assert.equal(mode.isAgentPlanModeToolAllowed('project_files_write'), false);
  assert.equal(mode.isAgentPlanModeToolAllowed('project_terminal'), false);
});

test('interaction mode is applied by the shared intent classifier without changing automatic routing', () => {
  const request = '请修复当前项目的构建错误';
  assert.deepEqual(
    intent.classifyAgentDeliverable(request, { interactionMode: 'auto' }),
    intent.classifyAgentDeliverable(request),
  );

  const conversation = intent.classifyAgentDeliverable(request, {
    interactionMode: 'conversation',
    projectWritable: true,
  });
  assert.equal(conversation.mode, 'discuss');
  assert.equal(conversation.deliverable, 'OTHER');

  const writableIncident = intent.classifyAgentDeliverable('当前项目构建失败', {
    interactionMode: 'work',
    projectWritable: true,
  });
  assert.equal(writableIncident.mode, 'execute');
  assert.ok(writableIncident.signals.includes('工作模式项目故障'));

  const softwareIncident = intent.classifyAgentDeliverable('这个软件打不开了', {
    interactionMode: 'work',
    projectWritable: true,
  });
  assert.equal(softwareIncident.mode, 'execute');
  assert.ok(softwareIncident.signals.includes('工作模式项目故障'));

  const readOnlyIncident = intent.classifyAgentDeliverable('当前项目构建失败', {
    interactionMode: 'work',
    projectWritable: false,
  });
  assert.notEqual(readOnlyIncident.mode, 'execute');
  assert.notEqual(intent.classifyAgentDeliverable('这个软件打不开了', {
    interactionMode: 'work',
    projectWritable: false,
  }).mode, 'execute');

  for (const requestText of [
    '修一下这个 bug',
    '把这个 bug 修一下并跑测试',
    '帮我看看这个 bug 怎么修',
    '项目跑不起来，修复一下',
    '把当前项目的上传问题修好并验证',
    '修复上传失败并复跑测试',
  ]) {
    assert.equal(intent.classifyAgentDeliverable(requestText, { interactionMode: 'work', projectWritable: true }).mode, 'execute', requestText);
  }
  assert.notEqual(intent.classifyAgentDeliverable('修一下这个 bug', { interactionMode: 'work', projectWritable: false }).mode, 'execute');
  assert.notEqual(intent.classifyAgentDeliverable('不要修复这个 bug', { interactionMode: 'work', projectWritable: true }).mode, 'execute');
  assert.notEqual(intent.classifyAgentDeliverable('请问如何修复这个 bug？', { interactionMode: 'work', projectWritable: true }).mode, 'execute');

  for (const question of ['为什么当前项目构建失败？', '如何修复当前项目的构建错误？']) {
    assert.notEqual(intent.classifyAgentDeliverable(question, {
      interactionMode: 'work',
      projectWritable: true,
    }).mode, 'execute', question);
  }

  const explicitFile = intent.classifyAgentDeliverable('请生成一个 Excel 文件', {
    interactionMode: 'conversation',
  });
  assert.equal(explicitFile.mode, 'execute');
});
