"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import { splitSkillMessage } from "@/lib/skill-picker";

/** 聊天气泡里的技能/插件前缀渲染成色块 chip，其余保持纯文本。 */
export default function SkillInlineText({ text, className }: { text: string; className?: string }) {
  return (
    <p className={className}>
      {splitSkillMessage(text).map((part, index) =>
        part.kind !== "text" ? (
          <span key={`${index}-${part.name}`} className="skill-inline-mention" data-skill-name={part.name} data-skill-kind={part.kind} title={`${part.kind === "plugin" ? "插件" : "技能"} · ${part.name}`}>
            <i aria-hidden="true"><WorkspaceIcon name={part.kind === "plugin" ? "plugin" : "skill"} size={14} /></i>
            <b>{part.name}</b>
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}
