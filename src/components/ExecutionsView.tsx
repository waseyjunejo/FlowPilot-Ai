import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
  RotateCcw,
  Search,
  XCircle,
} from 'lucide-react';
import { executeWorkflowAndPersist, loadExecutionSteps } from '../lib/orgService';
import type {
  AIAgentRecord,
  ExecutionRecord,
  ExecutionStepResult,
  OrganizationRecord,
  OrgUsageRecord,
  WorkflowRecord,
} from '../types/automation';

interface ExecutionsViewProps {
  user: User;
  org: OrganizationRecord;
  usage: OrgUsageRecord;
  workflows: WorkflowRecord[];
  agents: AIAgentRecord[];
  executions: ExecutionRecord[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const ExecutionsView: React.FC<ExecutionsViewProps> = ({
  user,
  org,
  usage,
  workflows,
  agents,
  executions,
  onRefresh,
  onToast,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'failed'>('all');
  const [search, setSearch] = useState('');
  const [selectedExecId, setSelectedExecId] = useState<string | null>(executions[0]?.id || null);
  const [steps, setSteps] = useState<ExecutionStepResult[]>([]);
  const [loadingSteps, setLoadingSteps] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedExecId(executions[0]?.id || null);
    setSteps([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org.id]);

  const filtered = useMemo(() => {
    return executions.filter((ex) => {
      if (statusFilter !== 'all' && ex.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return ex.workflowName.toLowerCase().includes(q) || ex.id.toLowerCase().includes(q);
      }
      return true;
    });
  }, [executions, statusFilter, search]);

  const selectedExec = useMemo(
    () => executions.find((e) => e.id === selectedExecId) || filtered[0] || null,
    [executions, filtered, selectedExecId]
  );

  useEffect(() => {
    if (!selectedExec) {
      setSteps([]);
      return;
    }
    let active = true;
    setLoadingSteps(true);
    loadExecutionSteps(org.id, selectedExec.id)
      .then((res) => {
        if (active) setSteps(res);
      })
      .catch(() => {
        if (active) setSteps([]);
      })
      .finally(() => {
        if (active) setLoadingSteps(false);
      });
    return () => {
      active = false;
    };
  }, [org.id, selectedExec]);

  const handleRetry = async (exec: ExecutionRecord) => {
    const wf = workflows.find((w) => w.id === exec.workflowId);
    if (!wf) {
      onToast('error', 'Original workflow no longer exists in this organization.');
      return;
    }
    let parsedInput: unknown = exec.inputPreview;
    try {
      parsedInput = JSON.parse(exec.inputPreview);
    } catch {
      parsedInput = { rawText: exec.inputPreview };
    }
    setRetryingId(exec.id);
    try {
      const { execution } = await executeWorkflowAndPersist({
        user,
        org,
        usage,
        workflow: wf,
        agents,
        inputPayload: parsedInput,
        triggerType: 'retry',
        retriedFromId: exec.id,
      });
      await onRefresh();
      setSelectedExecId(execution.id);
      onToast(
        execution.status === 'completed' ? 'success' : 'error',
        execution.status === 'completed'
          ? `Retry succeeded in ${execution.durationMs}ms.`
          : `Retry failed: ${execution.errorMessage || 'Inspect step logs'}`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold font-display text-slate-900 dark:text-white">
            Execution History &amp; Logs
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Inspect step-by-step server execution traces, AI token usage, and retry past runs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter workflow or ID..."
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
            />
          </div>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            aria-label="Refresh execution logs"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
        {(['all', 'completed', 'failed'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
              statusFilter === st
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {st}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden h-fit">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No execution records match your filter.
            </div>
          ) : (
            filtered.map((ex) => (
              <button
                key={ex.id}
                type="button"
                onClick={() => setSelectedExecId(ex.id)}
                className={`w-full text-left p-4 transition-colors ${
                  selectedExec?.id === ex.id
                    ? 'bg-blue-50/70 dark:bg-blue-950/40'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {ex.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : ex.status === 'failed' ? (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                    ) : (
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {ex.workflowName}
                    </span>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-slate-500 shrink-0">
                    {ex.durationMs}ms
                  </span>
                </div>
                <div className="mt-1 pl-6 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <span className="font-mono">{ex.id.slice(0, 11)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{ex.triggerType}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{ex.aiTokensUsed} tokens</span>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 h-fit">
          {!selectedExec ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Select an execution record to inspect step logs.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold font-display text-slate-900 dark:text-white">
                    {selectedExec.workflowName}
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 font-mono">
                    <span>{selectedExec.id}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{selectedExec.status}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedExec.durationMs}ms</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedExec.aiTokensUsed} AI tokens</span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={retryingId === selectedExec.id}
                  onClick={() => void handleRetry(selectedExec)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${retryingId === selectedExec.id ? 'animate-spin' : ''}`} />
                  {retryingId === selectedExec.id ? 'Retrying...' : 'Retry Run'}
                </button>
              </div>

              {selectedExec.errorMessage && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 flex items-start gap-2 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{selectedExec.errorMessage}</span>
                </div>
              )}

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Step-by-Step Trace
                </h3>
                {loadingSteps ? (
                  <div className="py-6 text-xs text-slate-400">Loading step logs...</div>
                ) : steps.length === 0 ? (
                  <div className="py-6 text-xs text-slate-400">No step logs recorded for this run.</div>
                ) : (
                  <div className="space-y-2.5">
                    {steps.map((s) => (
                      <div
                        key={s.id}
                        className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {s.order}. {s.nodeLabel}
                          </span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {s.status} · {s.attempts} attempt{s.attempts > 1 ? 's' : ''} · {s.durationMs}ms
                          </span>
                        </div>
                        {s.error && (
                          <div className="text-xs font-mono text-red-600 dark:text-red-400">
                            {s.error}
                          </div>
                        )}
                        {s.outputSummary && (
                          <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                            {s.outputSummary}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
