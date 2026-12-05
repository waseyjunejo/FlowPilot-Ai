import React from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Bot,
  Clock,
  Code2,
  GitBranch,
  Globe,
  Mail,
  Play,
  Send,
  Sparkles,
  Tags,
  Webhook,
} from 'lucide-react';
import type { NodeKind, WorkflowNodeData } from '../types/automation';

const KIND_META: Record<
  NodeKind,
  { category: string; icon: React.ComponentType<{ className?: string }>; accent: string }
> = {
  trigger_manual: { category: 'Trigger', icon: Play, accent: 'text-emerald-600 dark:text-emerald-400' },
  trigger_webhook: { category: 'Trigger', icon: Webhook, accent: 'text-emerald-600 dark:text-emerald-400' },
  ai_generate: { category: 'Gemini AI', icon: Sparkles, accent: 'text-blue-600 dark:text-blue-400' },
  ai_summarize: { category: 'Gemini AI', icon: Bot, accent: 'text-blue-600 dark:text-blue-400' },
  ai_classify: { category: 'Gemini AI', icon: Tags, accent: 'text-blue-600 dark:text-blue-400' },
  http_request: { category: 'Action', icon: Globe, accent: 'text-indigo-600 dark:text-indigo-400' },
  condition: { category: 'Logic', icon: GitBranch, accent: 'text-amber-600 dark:text-amber-400' },
  transform: { category: 'Data', icon: Code2, accent: 'text-slate-600 dark:text-slate-300' },
  delay: { category: 'Flow', icon: Clock, accent: 'text-slate-600 dark:text-slate-300' },
  action_email: { category: 'Action', icon: Mail, accent: 'text-indigo-600 dark:text-indigo-400' },
  action_webhook: { category: 'Action', icon: Send, accent: 'text-indigo-600 dark:text-indigo-400' },
};

export const FlowNodeCard: React.FC<NodeProps> = ({ data, selected }) => {
  const nodeData = data as unknown as WorkflowNodeData;
  const meta = KIND_META[nodeData.kind] || KIND_META.transform;
  const Icon = meta.icon;
  const isTrigger = nodeData.kind === 'trigger_manual' || nodeData.kind === 'trigger_webhook';
  const isCondition = nodeData.kind === 'condition';

  return (
    <div
      className={`min-w-[215px] max-w-[240px] rounded-xl border bg-white dark:bg-slate-900 px-3.5 py-3 shadow-xs transition-colors ${
        selected
          ? 'border-blue-600 ring-2 ring-blue-500/20'
          : 'border-slate-200 dark:border-slate-700'
      }`}
    >
      {!isTrigger && (
        <Handle
          type="target"
          position={Position.Left}
          className="!bg-slate-400 dark:!bg-slate-500 !border-white dark:!border-slate-900"
        />
      )}

      <div className="flex items-start gap-2.5">
        <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
          <Icon className={`w-3.5 h-3.5 ${meta.accent}`} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
            {meta.category}
          </div>
          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {nodeData.label}
          </div>
          {nodeData.description && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {nodeData.description}
            </div>
          )}
        </div>
      </div>

      {isCondition ? (
        <>
          <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-between text-[10px] font-mono text-slate-500">
            <span className="text-emerald-600 dark:text-emerald-400">true &rarr;</span>
            <span className="text-amber-600 dark:text-amber-400">false &rarr;</span>
          </div>
          <Handle
            type="source"
            id="true"
            position={Position.Right}
            style={{ top: '34%' }}
            className="!bg-emerald-500 !border-white dark:!border-slate-900"
          />
          <Handle
            type="source"
            id="false"
            position={Position.Right}
            style={{ top: '72%' }}
            className="!bg-amber-500 !border-white dark:!border-slate-900"
          />
        </>
      ) : (
        <Handle
          type="source"
          position={Position.Right}
          className="!bg-blue-600 !border-white dark:!border-slate-900"
        />
      )}
    </div>
  );
};
