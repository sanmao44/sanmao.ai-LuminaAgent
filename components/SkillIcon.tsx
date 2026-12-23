import WorkspaceIcon from '@/components/WorkspaceIcon';
type SkillIconProps = { size?: number };

export default function SkillIcon({ size = 16 }: SkillIconProps) {
  return <WorkspaceIcon name="skill" size={size} />;
}
