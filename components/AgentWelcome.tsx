import type { AgentOrbState } from '@/components/AgentOrb';
import AgentOrb from '@/components/AgentOrb';
import AgentCreativeFlowIcon from '@/components/AgentCreativeFlowIcon';
import AgentInteractionModeControl from '@/components/AgentInteractionModeControl';
import type { AgentInteractionMode } from '@/packages/contracts/planning';

type AgentWelcomeProps = {
  orbState: AgentOrbState;
  examples: string[];
  interactionMode: AgentInteractionMode;
  onInteractionModeChange: (mode: AgentInteractionMode) => void;
  recentDraft?: { title: string; prompt: string } | null;
  onSelectExample: (example: string, label: string) => void;
};

const creativeFlows = [
  {
    key: 'film',
    title: '规划短片',
    detail: '从脚本分镜到配音字幕',
    prompt: '我想做一条完整的短视频。请先理解我的目标，给出脚本、分镜、画面、配音和字幕的执行计划，确认后再逐步生成。',
  },
  {
    key: 'visual',
    title: '产品视觉',
    detail: '海报、主视觉和社媒图',
    prompt: '请帮我为一个产品建立一套视觉方案，先询问必要信息，再给出 3 个视觉方向，并推荐适合的图片模型和比例。',
  },
  {
    key: 'character',
    title: '角色一致性',
    detail: '跨镜头保持角色形象',
    prompt: '请帮我建立一个可持续复用的角色设定，整理外观、服装、风格和禁止变化项，再生成角色设定图和后续镜头方案。',
  },
  {
    key: 'iterate',
    title: '继续创作',
    detail: '从素材生成变体或视频',
    prompt: '我想基于已有素材继续创作。请先判断适合做局部编辑、生成变体、扩图还是转视频，并只修改我指定的部分。',
  },
] as const;

/** Empty Agent conversation state; input state remains owned by Page. */
export default function AgentWelcome({ orbState, examples, interactionMode, onInteractionModeChange, recentDraft, onSelectExample }: AgentWelcomeProps) {
  const modeDescription = interactionMode === 'conversation'
    ? '讨论与查询，不会操作本地项目、命令或窗口。'
    : interactionMode === 'plan'
      ? '计划模式已开启：先澄清需求并生成可确认计划，确认后再执行。'
    : interactionMode === 'work'
      ? '处理并验证已授权项目中的任务。'
      : '自动判断每条请求应该回答、联网还是执行。';

  return (
    <div className="agent-welcome">
      <div className="agent-welcome-heading">
        <AgentOrb state={orbState} label="" className="agent-welcome-orb" />
        <div>
          <h1>创作助手</h1>
          <p>直接提问、上传素材，或从下面的常用任务开始。</p>
        </div>
      </div>
      <div className="agent-welcome-mode">
        <span className="agent-welcome-mode-label">本轮模式</span>
        <AgentInteractionModeControl mode={interactionMode} onChange={onInteractionModeChange} compact />
        <small aria-live="polite">{modeDescription}</small>
      </div>
      <div className="creative-flow-grid" aria-label="创作路线">
        {creativeFlows.map((flow) => (
          <button
            key={flow.key}
            className="creative-flow-card"
            type="button"
            aria-label={`选择${flow.title}工作流`}
            onClick={() => onSelectExample(flow.prompt, flow.title)}
          >
            <AgentCreativeFlowIcon kind={flow.key} />
            <span className="creative-flow-card-content">
              <span className="creative-flow-card-head">
                <strong>{flow.title}</strong>
                <span className="creative-flow-card-arrow" aria-hidden="true">
                  <svg viewBox="0 0 24 24" focusable="false"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                </span>
              </span>
              <small>{flow.detail}</small>
            </span>
          </button>
        ))}
      </div>
      {recentDraft ? (
        <button
          type="button"
          className="agent-recent-draft"
          aria-label={`继续${recentDraft.title}`}
          onClick={() => onSelectExample(recentDraft.prompt, '继续最近创作')}
        >
          <span className="agent-recent-draft-copy">
            <strong>继续最近创作</strong>
            <small>{recentDraft.title}</small>
          </span>
          <span className="agent-recent-draft-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>
        </button>
      ) : null}
      <div className="example-grid agent-example-fallback" aria-label="更多示例">
        {examples.slice(0, 2).map((example) => (
          <button key={example} type="button" onClick={() => onSelectExample(example, '示例提示词')}>{example}</button>
        ))}
      </div>
    </div>
  );
}
