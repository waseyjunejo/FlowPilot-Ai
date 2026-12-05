import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Bot, Play, Plus, Save, Trash2 } from 'lucide-react';
import { deleteAgent, getAuthHeaders, saveAgent } from '../lib/orgService';
import { makeId } from '../lib/validation';
import type { AIAgentRecord } from '../types/automation';

interface AgentsViewProps {
  user: User;
  orgId: string;
  agents: AIAgentRecord[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const AgentsView: React.FC<AgentsViewProps> = ({
  user,
  orgId,
  agents,
  onRefresh,
  onToast,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(agents[0]?.id || null);
  const selected = agents.find((a) => a.id === selectedId) || null;

  const [editing, setEditing] = useState<{
    id: string;
    name: string;
    description: string;
    taskType: AIAgentRecord['taskType'];
    model: AIAgentRecord['model'];
    systemPrompt: string;
    outputFormat: AIAgentRecord['outputFormat'];
    isExample: boolean;
  } | null>(null);

  const [testInput, setTestInput] = useState(
    'Customer: Acme Health (800 employees). Message: We need SOC2 workflow automation for 40 support reps starting next quarter.'
  );
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEditing(null);
    setTestOutput(null);
    setSelectedId(agents[0]?.id || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  useEffect(() => {
    if (!editing && (!selectedId || !agents.some((a) => a.id === selectedId))) {
      setSelectedId(agents[0]?.id || null);
    }
  }, [agents, editing, selectedId]);

  const activeForm = editing || (selected
    ? {
        id: selected.id,
        name: selected.name,
        description: selected.description,
        taskType: selected.taskType,
        model: selected.model,
        systemPrompt: selected.systemPrompt,
        outputFormat: selected.outputFormat,
        isExample: selected.isExample,
      }
    : null);

  const startNew = () => {
    const id = makeId('ag');
    setSelectedId(null);
    setTestOutput(null);
    setEditing({
      id,
      name: 'New Automation Agent',
      description: 'Reusable Gemini instruction profile for workflow nodes.',
      taskType: 'generation',
      model: 'gemini-4-hydrogen',
      systemPrompt: 'You are an expert enterprise automation assistant. Respond clearly and concisely.',
      outputFormat: 'text',
      isExample: false,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeForm) return;
    setSaving(true);
    try {
      const saved = await saveAgent(user, orgId, activeForm);
      setEditing(null);
      setSelectedId(saved.id);
      await onRefresh();
      onToast('success', `Saved AI Agent "${saved.name}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save AI agent.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteAgent(orgId, id);
      if (selectedId === id) setSelectedId(null);
      setEditing(null);
      await onRefresh();
      onToast('info', 'AI Agent removed.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to delete agent.');
    }
  };

  const handleTest = async () => {
    if (!activeForm) return;
    setTesting(true);
    setTestOutput(null);
    try {
      const headers = await getAuthHeaders(user);
      const resp = await fetch('/api/agents/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          orgId,
          model: activeForm.model,
          systemPrompt: activeForm.systemPrompt,
          inputText: testInput,
        }),
      });
      const data = (await resp.json()) as { text?: string; tokensUsed?: number; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Agent test failed.');
      }
      setTestOutput(`${data.text || ''}\n\n[Tokens used: ${data.tokensUsed ?? 0}]`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to test AI agent.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold font-display text-slate-900 dark:text-white">
            Reusable AI Agents
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Configure Gemini system prompts and task profiles, test live outputs, and attach them to workflow AI nodes.
          </p>
        </div>
        <button
          type="button"
          onClick={startNew}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Create AI Agent
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Agent Roster */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden h-fit">
          {agents.length === 0 ? (
            <div className="p-6 text-sm text-slate-500 dark:text-slate-400 text-center">
              No AI agents yet. Create your first reusable instruction profile.
            </div>
          ) : (
            agents.map((ag) => (
              <button
                key={ag.id}
                type="button"
                onClick={() => {
                  setEditing(null);
                  setSelectedId(ag.id);
                  setTestOutput(null);
                }}
                className={`w-full text-left p-4 transition-colors ${
                  activeForm?.id === ag.id
                    ? 'bg-blue-50/70 dark:bg-blue-950/40'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Bot className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                    {ag.name}
                  </span>
                </div>
                <div className="mt-1 pl-6 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <span className="capitalize">{ag.taskType}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{ag.model}</span>
                  {ag.isExample && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-blue-600 dark:text-blue-400">Example</span>
                    </>
                  )}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Agent Config + Live Playground */}
        <div className="lg:col-span-8 space-y-6">
          {!activeForm ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Select an AI Agent on the left or create a new one.
            </div>
          ) : (
            <>
              <form
                onSubmit={handleSave}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
              >
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-base font-semibold font-display text-slate-900 dark:text-white">
                    Agent Configuration
                  </h2>
                  {!editing && selected && (
                    <button
                      type="button"
                      onClick={() => handleDelete(selected.id)}
                      className="inline-flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400 hover:underline"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Agent Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={activeForm.name}
                      onChange={(e) => setEditing({ ...activeForm, name: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Task Type
                    </label>
                    <select
                      value={activeForm.taskType}
                      onChange={(e) =>
                        setEditing({
                          ...activeForm,
                          taskType: e.target.value as AIAgentRecord['taskType'],
                        })
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="generation">Generation</option>
                      <option value="summarization">Summarization</option>
                      <option value="classification">Classification</option>
                      <option value="extraction">Extraction</option>
                      <option value="routing">Routing</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Gemini Model
                    </label>
                    <select
                      value={activeForm.model}
                      onChange={(e) =>
                        setEditing({
                          ...activeForm,
                          model: e.target.value as AIAgentRecord['model'],
                        })
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    >
                      <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                      <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Output Format
                    </label>
                    <select
                      value={activeForm.outputFormat}
                      onChange={(e) =>
                        setEditing({
                          ...activeForm,
                          outputFormat: e.target.value as AIAgentRecord['outputFormat'],
                        })
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="text">Plain Text / Markdown</option>
                      <option value="json">Structured JSON</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Description
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={activeForm.description}
                    onChange={(e) => setEditing({ ...activeForm, description: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    System Instructions
                  </label>
                  <textarea
                    rows={4}
                    required
                    maxLength={4000}
                    value={activeForm.systemPrompt}
                    onChange={(e) => setEditing({ ...activeForm, systemPrompt: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Saving...' : 'Save Agent'}
                  </button>
                </div>
              </form>

              {/* Server-Side Gemini Test Playground */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold font-display text-slate-900 dark:text-white">
                    Live Gemini Sandbox
                  </h3>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={handleTest}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {testing ? 'Running...' : 'Run Agent Test'}
                  </button>
                </div>

                <textarea
                  rows={3}
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  placeholder="Enter sample payload to test this agent..."
                />

                {testOutput !== null && (
                  <pre className="p-4 rounded-lg bg-slate-950 text-slate-100 text-xs font-mono whitespace-pre-wrap overflow-x-auto">
                    {testOutput}
                  </pre>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
