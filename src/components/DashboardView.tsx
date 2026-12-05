import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Cpu,
  Play,
  Plus,
  Workflow as WorkflowIcon,
  XCircle,
} from 'lucide-react';
import type {
  ExecutionRecord,
  OrganizationRecord,
  OrgUsageRecord,
  WorkflowRecord,
} from '../types/automation';

interface DashboardViewProps {
  org: OrganizationRecord;
  workflows: WorkflowRecord[];
  executions: ExecutionRecord[];
  usage: OrgUsageRecord;
  onCreateWorkflow: () => void;
  onOpenWorkflow: (workflowId: string) => void;
  onRunWorkflow: (workflow: WorkflowRecord) => void;
  onOpenExecutions: () => void;
  onOpenSettings: () => void;
}

function toDateObj(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return ts;
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate();
  }
  return null;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  org,
  workflows,
  executions,
  usage,
  onCreateWorkflow,
  onOpenWorkflow,
  onRunWorkflow,
  onOpenExecutions,
  onOpenSettings,
}) => {
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const [chartRange, setChartRange] = useState<'7d' | '14d'>('7d');

  const activeWorkflows = workflows.filter((w) => w.status === 'active').length;
  const completedCount = executions.filter((e) => e.status === 'completed').length;
  const failedCount = executions.filter((e) => e.status === 'failed').length;
  const totalFinished = completedCount + failedCount;
  const successRate = totalFinished > 0 ? Math.round((completedCount / totalFinished) * 100) : 100;
  const quotaPct = Math.min(100, Math.round((usage.executionsCount / Math.max(1, org.monthlyExecutionLimit)) * 100));

  const chartBuckets = useMemo(() => {
    const days = chartRange === '7d' ? 7 : 14;
    const now = new Date();
    const list: Array<{ label: string; iso: string; success: number; failed: number; total: number }> = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      list.push({ label, iso, success: 0, failed: 0, total: 0 });
    }
    const map = new Map(list.map((b) => [b.iso, b]));
    for (const ex of executions) {
      const dt = toDateObj(ex.createdAt);
      if (!dt) continue;
      const key = dt.toISOString().slice(0, 10);
      const bucket = map.get(key);
      if (bucket) {
        bucket.total += 1;
        if (ex.status === 'completed') bucket.success += 1;
        if (ex.status === 'failed') bucket.failed += 1;
      }
    }
    return list;
  }, [executions, chartRange]);

  const maxRuns = Math.max(1, ...chartBuckets.map((b) => b.total));

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Workflows</span>
            <WorkflowIcon className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
            {workflows.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {activeWorkflows} active · {workflows.filter((w) => w.isExample).length} example
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Monthly Executions</span>
            <Activity className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
            {usage.executionsCount}{' '}
            <span className="text-sm font-normal text-slate-400">/ {org.monthlyExecutionLimit}</span>
          </div>
          <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all ${quotaPct >= 90 ? 'bg-red-600' : 'bg-blue-600'}`}
              style={{ width: `${quotaPct}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Success Rate</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
            {successRate}%
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {completedCount} completed · {failedCount} failed
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Gemini AI Tokens</span>
            <Cpu className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
            {usage.aiTokensUsed.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {usage.aiCallsCount} AI node calls · {usage.webhookCallsCount} webhooks
          </div>
        </div>
      </div>

      {/* Interactive Analytics + Quota Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold font-display text-slate-900 dark:text-white">
                Execution Volume &amp; Reliability
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Real-time workflow runs recorded in {org.name}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['7d', '14d'] as const).map((range) => (
                <button
                  key={range}
                  type="button"
                  onClick={() => setChartRange(range)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    chartRange === range
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {range === '7d' ? 'Last 7 Days' : 'Last 14 Days'}
                </button>
              ))}
            </div>
          </div>

          <div className="relative h-56 flex items-end gap-2 pt-6 pb-2 border-b border-slate-100 dark:border-slate-800">
            {chartBuckets.map((bucket, idx) => {
              const totalHeight = Math.round((bucket.total / maxRuns) * 100);
              const failHeight = bucket.total > 0 ? Math.round((bucket.failed / bucket.total) * totalHeight) : 0;
              const successHeight = Math.max(0, totalHeight - failHeight);
              const isHovered = hoveredDayIdx === idx;

              return (
                <div
                  key={bucket.iso}
                  onMouseEnter={() => setHoveredDayIdx(idx)}
                  onMouseLeave={() => setHoveredDayIdx(null)}
                  className="flex-1 h-full flex flex-col justify-end items-center group relative cursor-pointer"
                >
                  {isHovered && (
                    <div className="absolute -top-2 z-10 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-mono tabular-nums whitespace-nowrap shadow-md pointer-events-none">
                      {bucket.label}: {bucket.success} ok · {bucket.failed} err
                    </div>
                  )}
                  <div className="w-full max-w-[36px] h-full flex flex-col justify-end gap-0.5">
                    {bucket.total === 0 ? (
                      <div className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-sm" />
                    ) : (
                      <>
                        {failHeight > 0 && (
                          <div
                            className="w-full bg-red-500 rounded-t-sm transition-all"
                            style={{ height: `${Math.max(4, failHeight)}%` }}
                          />
                        )}
                        {successHeight > 0 && (
                          <div
                            className={`w-full bg-blue-600 dark:bg-blue-500 ${
                              failHeight === 0 ? 'rounded-t-sm' : ''
                            } rounded-b-sm transition-all`}
                            style={{ height: `${Math.max(6, successHeight)}%` }}
                          />
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
            <span>{chartBuckets[0]?.label}</span>
            <span>{chartBuckets[Math.floor(chartBuckets.length / 2)]?.label}</span>
            <span>{chartBuckets[chartBuckets.length - 1]?.label}</span>
          </div>
        </div>

        {/* Plan & Usage Summary */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold font-display text-slate-900 dark:text-white">
                Organization Quota
              </h2>
              <span className="text-xs font-medium text-blue-600 dark:text-blue-400 capitalize">
                {org.plan} Plan
              </span>
            </div>

            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-400">Monthly runs</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                  {usage.executionsCount} / {org.monthlyExecutionLimit}
                </span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-400">AI node calls</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                  {usage.aiCallsCount} / {org.aiNodesLimit}
                </span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-600 dark:text-slate-400">Webhook triggers</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                  {usage.webhookCallsCount} / {org.webhookTriggerLimit}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <span>Manage Limits &amp; Plan</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom Split: Workflows + Recent Executions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold font-display text-slate-900 dark:text-white">
                Organization Workflows
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sample workflows are labeled as Example for quick testing
              </p>
            </div>
            <button
              type="button"
              onClick={onCreateWorkflow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Workflow
            </button>
          </div>

          {workflows.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">No workflows created yet.</p>
              <button
                type="button"
                onClick={onCreateWorkflow}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
              >
                Create First Workflow
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {workflows.slice(0, 6).map((wf) => (
                <div key={wf.id} className="py-3 flex items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => onOpenWorkflow(wf.id)}
                    className="text-left min-w-0 flex-1 group"
                  >
                    <div className="text-sm font-medium text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                      {wf.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                      <span className="capitalize">{wf.status}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{wf.triggerType} trigger</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{wf.executionCount} runs</span>
                      {wf.isExample && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-600 dark:text-blue-400 font-medium">Example</span>
                        </>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRunWorkflow(wf)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0"
                  >
                    <Play className="w-3 h-3" />
                    Run
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold font-display text-slate-900 dark:text-white">
                Recent Executions
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Latest server-side runs across this organization
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenExecutions}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              View All Logs
            </button>
          </div>

          {executions.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Run any workflow to see real-time server execution traces here.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {executions.slice(0, 6).map((ex) => (
                <div key={ex.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {ex.status === 'completed' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : ex.status === 'failed' ? (
                        <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      )}
                      <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {ex.workflowName}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 pl-6 flex items-center gap-2">
                      <span className="capitalize">{ex.status}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{ex.triggerType}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{ex.stepsCount} steps</span>
                    </div>
                  </div>
                  <div className="text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                    {ex.durationMs}ms
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
