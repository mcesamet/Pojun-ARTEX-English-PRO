"use client";

import * as React from "react";

import {
  ActivityIcon,
  AlertTriangleIcon,
  BugIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  ImageIcon,
  ImageOffIcon,
  KeyRoundIcon,
  CoinsIcon,
  GlobeIcon,
  ListChecksIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TargetIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";

import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ArtifactDataViewerDialog } from "@/components/artifact-data-viewer";
import { TaskCredentialDialog } from "@/components/task-credential-dialog";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ZoomableImageDialog } from "@/components/zoomable-image-dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { toast } from "sonner";
import type {
  AuthCheckResult,
  AssetInterceptKind,
  AssetInterceptRule,
  Finding,
  ModelTokenStat,
  Stats,
  Task,
  ProgramProfile,
  TaskConstraint,
  TaskEgressResponse,
  TaskEgressSnapshot,
  TaskGoal,
  TaskArtifact,
  TaskAuthConfigView,
  TaskCredential,
  TaskNode,
  TaskScopeRow,
} from "@/lib/types";

// 紧凑格式化 token 数（12345 → 12.3k，2000000 → 2M）。
function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return String(n);
}

// 缓存命中率 = 缓存读 / 输入（InputTokens 已含 cache_read 子集，故比值在 0–100%）。
function cacheHitRate(cacheRead: number, input: number): string {
  if (input <= 0) return "—";
  return `${Math.round((cacheRead / input) * 100)}%`;
}

// 测试范围一条的显示值：域名 / 网段 / 公司。
function scopeValue(row: TaskScopeRow): string {
  if (row.value) return row.value;
  if (row.domain) return row.domain;
  if (row.net) return row.net;
  if (row.company_id) return row.company_name?.trim() ? row.company_name : `Company #${row.company_id}`;
  return "—";
}

const SCOPE_KIND_LABELS: Record<TaskScopeRow["kind"], string> = {
  company: "Company",
  root_domain: "Root domain",
  subdomain: "Subdomain",
  ip: "IP",
  cidr: "CIDR range",
  icp: "ICP",
  keyword: "Keyword",
};

const SCOPE_SOURCE_LABELS: Record<TaskScopeRow["source"], string> = {
  auto: "Automatic",
  agent: "Agent",
  manual: "Manual",
};

function StatCard({
  label,
  value,
  sub,
  icon: Icon,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  icon: React.ElementType;
}) {
  return (
    <Card className="gap-1.5">
      <CardHeader className="pb-0">
        <CardDescription className="flex items-center gap-1.5">
          <Icon className="size-3.5" /> {label}
        </CardDescription>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      {sub && <CardContent className="text-muted-foreground text-xs">{sub}</CardContent>}
    </Card>
  );
}

export function OverviewTab({ taskId }: { taskId: string }) {
  const [task, setTask] = React.useState<Task | null>(null);
  const [stats, setStats] = React.useState<Stats | null>(null);
  const [intents, setIntents] = React.useState<TaskNode[]>([]);
  const [findings, setFindings] = React.useState<Finding[]>([]);
  const [coverage, setCoverage] = React.useState<{
    enabled: boolean;
    scope_rows: number;
    denominator: number;
    tested: number;
    pct: number | null;
    by_type: { type: string; total: number; tested: number }[];
  } | null>(null);
  // 正在重跑的意图 id（含 "__all__" 表示批量），用于禁用按钮 + 转圈。
  const [rerunning, setRerunning] = React.useState<Set<string>>(new Set());
  // 测试范围列表 + 新增表单状态。
  const [scope, setScope] = React.useState<TaskScopeRow[]>([]);
  const [scopeKind, setScopeKind] = React.useState<TaskScopeRow["kind"]>("root_domain");
  const [scopeValueInput, setScopeValueInput] = React.useState("");
  const [scopeBusy, setScopeBusy] = React.useState(false);
  const [scopeErr, setScopeErr] = React.useState("");
  // 按模型的 token 用量（来自常开的 llm_usage 计量账本，逐次精确）。
  const [modelTokens, setModelTokens] = React.useState<ModelTokenStat[]>([]);
  // 目标管理：目标列表 + 新增表单 + 行内编辑状态。
  const [goals, setGoals] = React.useState<TaskGoal[]>([]);
  const [goalText, setGoalText] = React.useState("");
  const [goalVuln, setGoalVuln] = React.useState("");
  const [goalBusy, setGoalBusy] = React.useState(false);
  const [goalErr, setGoalErr] = React.useState("");
  const [editingGoalId, setEditingGoalId] = React.useState<string | null>(null);
  const [editText, setEditText] = React.useState("");
  const [editVuln, setEditVuln] = React.useState("");
  // 约束管理：约束列表 + 新增表单 + 行内编辑状态。
  const [constraints, setConstraints] = React.useState<TaskConstraint[]>([]);
  const [conText, setConText] = React.useState("");
  const [conKind, setConKind] = React.useState<TaskConstraint["kind"]>("deny");
  const [conBusy, setConBusy] = React.useState(false);
  const [conErr, setConErr] = React.useState("");
  const [editingConId, setEditingConId] = React.useState<string | null>(null);
  const [editConText, setEditConText] = React.useState("");
  const [editConKind, setEditConKind] = React.useState<TaskConstraint["kind"]>("deny");

  const loadTokens = React.useCallback(async () => {
    try {
      const resp = await api.tokensByModel(taskId);
      setModelTokens(resp.models);
    } catch {
      // 忽略：无 PG 时接口报错，卡片自然为空
    }
  }, [taskId]);

  const loadScope = React.useCallback(async () => {
    try {
      const resp = await api.taskScope(taskId);
      setScope(resp.scope);
    } catch {
      // 忽略：无 asset store 时接口 503，范围卡片自然为空
    }
  }, [taskId]);

  const loadGoals = React.useCallback(async () => {
    try {
      const resp = await api.taskGoals(taskId);
      setGoals(resp.goals);
    } catch {
      // 忽略：瞬时错误，下次轮询重试
    }
  }, [taskId]);

  const addGoal = async () => {
    const text = goalText.trim();
    if (!text) return;
    setGoalBusy(true);
    setGoalErr("");
    try {
      await api.addGoal(taskId, text, goalVuln.trim() || undefined);
      setGoalText("");
      setGoalVuln("");
      await loadGoals();
    } catch (e) {
      setGoalErr(e instanceof Error ? e.message : "Failed to add");
    } finally {
      setGoalBusy(false);
    }
  };

  const startEditGoal = (g: TaskGoal) => {
    setEditingGoalId(g.id);
    setEditText(g.text);
    setEditVuln(g.vulnclass ?? "");
  };

  const cancelEditGoal = () => {
    setEditingGoalId(null);
    setEditText("");
    setEditVuln("");
  };

  const saveEditGoal = async (g: TaskGoal) => {
    const text = editText.trim();
    if (!text) return;
    setGoalBusy(true);
    setGoalErr("");
    try {
      await api.updateGoal(taskId, g.id, text, editVuln.trim() || undefined);
      cancelEditGoal();
      await loadGoals();
    } catch (e) {
      setGoalErr(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setGoalBusy(false);
    }
  };

  const removeGoal = async (g: TaskGoal) => {
    setGoals((prev) => prev.filter((x) => x.id !== g.id));
    try {
      await api.deleteGoal(taskId, g.id);
    } catch {
      await loadGoals(); // 删除失败：重新拉取还原
    }
  };

  const loadConstraints = React.useCallback(async () => {
    try {
      const resp = await api.taskConstraints(taskId);
      setConstraints(resp.constraints);
    } catch {
      // 忽略：瞬时错误，下次轮询重试
    }
  }, [taskId]);

  const addConstraint = async () => {
    const text = conText.trim();
    if (!text) return;
    setConBusy(true);
    setConErr("");
    try {
      await api.addConstraint(taskId, text, conKind);
      setConText("");
      await loadConstraints();
    } catch (e) {
      setConErr(e instanceof Error ? e.message : "Failed to add");
    } finally {
      setConBusy(false);
    }
  };

  const startEditConstraint = (c: TaskConstraint) => {
    setEditingConId(c.id);
    setEditConText(c.text);
    setEditConKind(c.kind);
  };

  const cancelEditConstraint = () => {
    setEditingConId(null);
    setEditConText("");
    setEditConKind("deny");
  };

  const saveEditConstraint = async (c: TaskConstraint) => {
    const text = editConText.trim();
    if (!text) return;
    setConBusy(true);
    setConErr("");
    try {
      await api.updateConstraint(taskId, c.id, text, editConKind);
      cancelEditConstraint();
      await loadConstraints();
    } catch (e) {
      setConErr(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setConBusy(false);
    }
  };

  const removeConstraint = async (c: TaskConstraint) => {
    setConstraints((prev) => prev.filter((x) => x.id !== c.id));
    try {
      await api.deleteConstraint(taskId, c.id);
    } catch {
      await loadConstraints(); // 删除失败：重新拉取还原
    }
  };

  const addScope = async () => {
    const value = scopeValueInput.trim();
    if (!value) return;
    setScopeBusy(true);
    setScopeErr("");
    try {
      await api.addTaskScope(taskId, scopeKind, value);
      setScopeValueInput("");
      await loadScope();
    } catch (e) {
      setScopeErr(e instanceof Error ? e.message : "Failed to add");
    } finally {
      setScopeBusy(false);
    }
  };

  const removeScope = async (row: TaskScopeRow) => {
    setScope((prev) => prev.filter((s) => s.id !== row.id));
    try {
      await api.deleteTaskScope(taskId, row.id);
    } catch {
      await loadScope(); // 删除失败：重新拉取还原
    }
  };

  const markRerun = (key: string, on: boolean) =>
    setRerunning((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  // 重跑单条：置回 open（乐观更新本地 state，3s 轮询兜底），worker 会重新认领、从头再跑。
  const rerunOne = async (id: string) => {
    markRerun(id, true);
    try {
      await api.rerunIntent(taskId, id);
      setIntents((prev) => prev.map((i) => (i.id === id ? { ...i, state: "open" } : i)));
    } catch {
      // 失败忽略：下次轮询仍显示 blocked，用户可再点
    } finally {
      markRerun(id, false);
    }
  };

  // 批量重跑本任务全部 blocked。
  const rerunAll = async () => {
    markRerun("__all__", true);
    try {
      await api.rerunBlocked(taskId);
      setIntents((prev) => prev.map((i) => (i.state === "blocked" ? { ...i, state: "open" } : i)));
    } catch {
      // ignore
    } finally {
      markRerun("__all__", false);
    }
  };

  React.useEffect(() => {
    let cancelled = false;
    let loading = false;

    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const [taskResp, statsResp, intentsResp, findingsResp] = await Promise.all([
          api.task(taskId),
          api.stats(taskId),
          api.intents(taskId),
          api.findings(taskId),
        ]);
        if (cancelled) return;
        const activeTask = statsResp.active_task;
        setTask(
          activeTask
            ? {
                ...taskResp,
                in_flight: activeTask.in_flight,
                goals_total: activeTask.goals_total,
                goals_met: activeTask.goals_met,
                engine_mode: statsResp.engine_mode ?? activeTask.engine_mode,
                paused: activeTask.paused,
              }
            : taskResp,
        );
        setStats(statsResp);
        setIntents(intentsResp);
        setFindings(findingsResp);
        // coverage is independent + may 503 when no asset store — fetch separately so
        // its failure never blocks the others.
        api
          .taskCoverage(taskId)
          .then((c) => {
            if (!cancelled) setCoverage(c);
          })
          .catch(() => {
            // A transient coverage failure is retried by the next poll.
          });
      } catch {
        // transient errors are ignored; the next poll will retry
      } finally {
        loading = false;
      }
    };

    void load();
    void loadScope();
    void loadTokens();
    void loadGoals();
    void loadConstraints();
    const timer = setInterval(() => {
      void load();
      void loadTokens();
      void loadGoals();
      void loadConstraints();
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [taskId, loadScope, loadTokens, loadGoals, loadConstraints]);

  const running = intents.filter((i) => i.state === "running");
  const open = intents.filter((i) => i.state === "open");
  const blocked = intents.filter((i) => i.state === "blocked");
  const taskFindings = findings.filter((f) => f.task_id === taskId);
  const goalsPct = task?.goals_total ? Math.round(((task.goals_met ?? 0) / task.goals_total) * 100) : 0;
  // token 合计（跨全部模型），用于卡片头部总览。
  const tokenTotals = modelTokens.reduce(
    (acc, m) => {
      acc.input += m.input_tokens;
      acc.output += m.output_tokens;
      acc.cacheRead += m.cache_read_tokens;
      acc.cacheWrite += m.cache_write_tokens;
      acc.calls += m.calls;
      return acc;
    },
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 },
  );

  return (
    <div className="flex flex-col gap-4">
      {/* 原始任务描述与目标(创建时填写的),置顶便于随时回看。 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <TargetIcon className="size-4 text-primary" /> Task description and goal
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <div className="font-medium text-muted-foreground text-xs">Description</div>
            <p className="whitespace-pre-wrap break-words text-sm">{task?.description?.trim() || "—"}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="font-medium text-muted-foreground text-xs">Goal</div>
            <p className="whitespace-pre-wrap break-words text-sm">{task?.goal?.trim() || "—"}</p>
          </div>
        </CardContent>
      </Card>
      {/* 出口回执（issue #39）：构建时只读快照，非实时值；不改任何请求行为。 */}
      <TaskEgressCard taskId={taskId} status={task?.status} />
      <TaskProgramProfileCard taskId={taskId} />
      {/* 任务级登录凭据（v0.4.8）：摘要 + 一次真实登录自检；未配置时不渲染。 */}
      <TaskAuthCard taskId={taskId} />
      {/* 证据附件（v0.4.9）：截图缩略图 + 数据样本/日志列表 + 证据包下载。 */}
      <TaskArtifactsCard taskId={taskId} />
      {/* 目标管理：查看/新增/修改/删除本任务的探索目标。新增与修改会通知规划者并复活任务，
          删除仅通知规划者（不复活）。目标 = 最终可交付/可核验的结果，不是攻击步骤或侦察动作。 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ListChecksIcon className="size-4 text-primary" /> Goal management
            <span className="font-normal text-muted-foreground text-xs">
              (Verifiable outcomes, {goals.length} total; adding or editing notifies the planner and resumes the task)
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {/* 新增表单 */}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="h-7 min-w-56 flex-1 text-sm"
              placeholder="Add a goal, e.g. verify unauthorized access to an administrator account"
              value={goalText}
              onChange={(e) => setGoalText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void addGoal();
              }}
              disabled={goalBusy}
            />
            <Input
              className="h-7 w-32 text-sm"
              placeholder="Finding type (optional)"
              value={goalVuln}
              onChange={(e) => setGoalVuln(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void addGoal();
              }}
              disabled={goalBusy}
            />
            <Button size="sm" variant="outline" disabled={goalBusy || !goalText.trim()} onClick={() => void addGoal()}>
              <PlusIcon className="size-3.5" /> Add
            </Button>
            {goalErr && <span className="text-red-500 text-xs">{goalErr}</span>}
          </div>
          {/* 目标列表 */}
          {goals.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {goals.map((g) =>
                editingGoalId === g.id ? (
                  <div key={g.id} className="flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5">
                    <Input
                      className="h-7 min-w-56 flex-1 text-sm"
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void saveEditGoal(g);
                        if (e.key === "Escape") cancelEditGoal();
                      }}
                      disabled={goalBusy}
                      autoFocus
                    />
                    <Input
                      className="h-7 w-32 text-sm"
                      placeholder="Finding type (optional)"
                      value={editVuln}
                      onChange={(e) => setEditVuln(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void saveEditGoal(g);
                        if (e.key === "Escape") cancelEditGoal();
                      }}
                      disabled={goalBusy}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5"
                      disabled={goalBusy || !editText.trim()}
                      onClick={() => void saveEditGoal(g)}
                    >
                      <CheckIcon className="size-3.5 text-emerald-500" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5"
                      disabled={goalBusy}
                      onClick={cancelEditGoal}
                    >
                      <XIcon className="size-3.5" />
                    </Button>
                  </div>
                ) : (
                  <div key={g.id} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                    <StatusBadge domain="goal" value={g.state} />
                    <span className="min-w-0 flex-1 break-words">{g.text}</span>
                    {g.vulnclass && (
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">
                        {g.vulnclass}
                      </span>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5"
                      disabled={goalBusy}
                      onClick={() => startEditGoal(g)}
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5"
                      disabled={goalBusy}
                      onClick={() => void removeGoal(g)}
                    >
                      <Trash2Icon className="size-3.5 text-red-500" />
                    </Button>
                  </div>
                ),
              )}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">No goals yet. The planner uses goals to assign exploration intents and determine completion.</p>
          )}
        </CardContent>
      </Card>
      {/* 操作约束管理：allow=允许 / deny=禁止。约束会在下一轮规划时注入 planner/worker 的系统
          提示以框定探索边界（注入范围可在 系统设置 里按 planner/worker 开关）。改动不即时打断，
          下一轮规划自然读到。 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlertIcon className="size-4 text-amber-500" /> Operational constraints
            <span className="font-normal text-muted-foreground text-xs">
              (Define planner/worker exploration boundaries, {constraints.length} total; changes take effect next planning round)
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {/* 新增表单 */}
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect
              size="sm"
              value={conKind}
              onChange={(e) => setConKind(e.target.value as TaskConstraint["kind"])}
            >
              <NativeSelectOption value="deny">Deny</NativeSelectOption>
              <NativeSelectOption value="allow">Allow</NativeSelectOption>
            </NativeSelect>
            <Input
              className="h-7 min-w-56 flex-1 text-sm"
              placeholder="A constraint, e.g. test only the current port; do not scan others"
              value={conText}
              onChange={(e) => setConText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void addConstraint();
              }}
              disabled={conBusy}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={conBusy || !conText.trim()}
              onClick={() => void addConstraint()}
            >
              <PlusIcon className="size-3.5" /> Add
            </Button>
            {conErr && <span className="text-red-500 text-xs">{conErr}</span>}
          </div>
          {/* 约束列表 */}
          {constraints.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {constraints.map((c) =>
                editingConId === c.id ? (
                  <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5">
                    <NativeSelect
                      size="sm"
                      value={editConKind}
                      onChange={(e) => setEditConKind(e.target.value as TaskConstraint["kind"])}
                    >
                      <NativeSelectOption value="deny">Deny</NativeSelectOption>
                      <NativeSelectOption value="allow">Allow</NativeSelectOption>
                    </NativeSelect>
                    <Input
                      className="h-7 min-w-56 flex-1 text-sm"
                      value={editConText}
                      onChange={(e) => setEditConText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void saveEditConstraint(c);
                        if (e.key === "Escape") cancelEditConstraint();
                      }}
                      disabled={conBusy}
                      autoFocus
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5"
                      disabled={conBusy || !editConText.trim()}
                      onClick={() => void saveEditConstraint(c)}
                    >
                      <CheckIcon className="size-3.5 text-emerald-500" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5"
                      disabled={conBusy}
                      onClick={cancelEditConstraint}
                    >
                      <XIcon className="size-3.5" />
                    </Button>
                  </div>
                ) : (
                  <div key={c.id} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${
                        c.kind === "allow"
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : "bg-red-500/15 text-red-600 dark:text-red-400"
                      }`}
                    >
                      {c.kind === "allow" ? "Allow" : "Deny"}
                    </span>
                    <span className="min-w-0 flex-1 break-words">{c.text}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5"
                      disabled={conBusy}
                      onClick={() => startEditConstraint(c)}
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5"
                      disabled={conBusy}
                      onClick={() => void removeConstraint(c)}
                    >
                      <Trash2Icon className="size-3.5 text-red-500" />
                    </Button>
                  </div>
                ),
              )}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              No operational constraints. They are extracted from the description and goal when a task is created, or can be managed here to define allowed and prohibited actions.
            </p>
          )}
        </CardContent>
      </Card>
      <TaskInterceptRulesCard taskId={taskId} />
      {coverage?.enabled && coverage.scope_rows > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <TargetIcon className="size-4 text-emerald-500" /> Asset test coverage
              <span className="font-normal text-muted-foreground text-xs">(Estimate)</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex items-baseline gap-3">
              <span className="font-semibold text-2xl tabular-nums">
                {coverage.pct != null ? `${Math.round(coverage.pct * 100)}%` : "—"}
              </span>
              <span className="text-muted-foreground text-sm">
                Tested {coverage.tested} / In scope {coverage.denominator}
              </span>
            </div>
            {coverage.pct != null && <Progress value={Math.round(coverage.pct * 100)} />}
            {coverage.by_type.length > 0 && (
              <div className="flex flex-wrap gap-1.5 text-xs">
                {coverage.by_type.map((b) => (
                  <span key={b.type} className="rounded bg-muted px-1.5 py-0.5">
                    <span className="text-muted-foreground">{b.type}</span>{" "}
                    <span className="font-medium tabular-nums">
                      {b.tested}/{b.total}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {/* LLM Token 用量：按模型分组，数据来自 llm_records（需开启 LLM 录制）。 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CoinsIcon className="size-4 text-amber-500" /> LLM token usage
            <span className="font-normal text-muted-foreground text-xs">
              (By model{tokenTotals.calls > 0 ? ` · ${tokenTotals.calls} calls` : ""})
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {modelTokens.length > 0 ? (
            <>
              {/* 合计总览 */}
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
                <span className="tabular-nums">
                  <span className="text-muted-foreground">Input </span>
                  <span className="font-semibold">{fmtTokens(tokenTotals.input)}</span>
                </span>
                <span className="tabular-nums">
                  <span className="text-muted-foreground">Output </span>
                  <span className="font-semibold">{fmtTokens(tokenTotals.output)}</span>
                </span>
                <span className="tabular-nums">
                  <span className="text-muted-foreground">Cache read </span>
                  <span className="font-semibold">{fmtTokens(tokenTotals.cacheRead)}</span>
                </span>
                <span className="tabular-nums">
                  <span className="text-muted-foreground">Cache hit rate </span>
                  <span className="font-semibold text-emerald-500">
                    {cacheHitRate(tokenTotals.cacheRead, tokenTotals.input)}
                  </span>
                </span>
              </div>
              {/* 按模型明细表 */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground text-xs">
                      <th className="py-1.5 pr-3 font-medium">Model</th>
                      <th className="py-1.5 pr-3 text-right font-medium">Calls</th>
                      <th className="py-1.5 pr-3 text-right font-medium">Input</th>
                      <th className="py-1.5 pr-3 text-right font-medium">Output</th>
                      <th className="py-1.5 pr-3 text-right font-medium">Cache read</th>
                      <th className="py-1.5 text-right font-medium">Hit rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {modelTokens.map((m) => (
                      <tr key={m.model} className="border-b last:border-0">
                        <td className="max-w-[16rem] truncate py-1.5 pr-3 font-mono text-xs" title={m.model}>
                          {m.model}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{m.calls}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{fmtTokens(m.input_tokens)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{fmtTokens(m.output_tokens)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{fmtTokens(m.cache_read_tokens)}</td>
                        <td className="py-1.5 text-right text-emerald-500 tabular-nums">
                          {cacheHitRate(m.cache_read_tokens, m.input_tokens)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="text-muted-foreground text-sm">No LLM usage yet. The task may not have made any calls, or records may still be writing.</p>
          )}
        </CardContent>
      </Card>
      {/* 测试范围：覆盖度分母 + 授权边界，可手动增删。 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheckIcon className="size-4 text-emerald-500" /> Test scope
            <span className="font-normal text-muted-foreground text-xs">
              (Coverage denominator and authorization boundary, {scope.length} total)
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {/* 新增表单 */}
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect
              size="sm"
              value={scopeKind}
              onChange={(e) => setScopeKind(e.target.value as TaskScopeRow["kind"])}
            >
              <NativeSelectOption value="root_domain">Root domain</NativeSelectOption>
              <NativeSelectOption value="subdomain">Subdomain</NativeSelectOption>
              <NativeSelectOption value="ip">IP</NativeSelectOption>
              <NativeSelectOption value="cidr">CIDR range</NativeSelectOption>
              <NativeSelectOption value="icp">ICP</NativeSelectOption>
              <NativeSelectOption value="keyword">Keyword</NativeSelectOption>
              <NativeSelectOption value="company">Company</NativeSelectOption>
            </NativeSelect>
            <Input
              className="h-7 w-56 text-sm"
              placeholder={
                scopeKind === "company"
                  ? "Company name or ID"
                  : scopeKind === "ip" || scopeKind === "cidr"
                    ? "e.g. 10.0.0.1 or 10.0.0.0/24"
                    : scopeKind === "icp"
                      ? "e.g. ICP record number"
                      : scopeKind === "keyword"
                        ? "e.g. company keyword"
                        : "e.g. example.com"
              }
              value={scopeValueInput}
              onChange={(e) => setScopeValueInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void addScope();
              }}
              disabled={scopeBusy}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={scopeBusy || !scopeValueInput.trim()}
              onClick={() => void addScope()}
            >
              <PlusIcon className="size-3.5" /> Add
            </Button>
            {scopeErr && <span className="text-red-500 text-xs">{scopeErr}</span>}
          </div>
          {/* 范围列表 */}
          {scope.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {scope.map((row) => (
                <div key={row.id} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">
                    {SCOPE_KIND_LABELS[row.kind]}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{scopeValue(row)}</span>
                  <span className="shrink-0 text-muted-foreground text-xs">{SCOPE_SOURCE_LABELS[row.source]}</span>
                  {row.task_id.toString() === taskId ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5"
                      onClick={() => void removeScope(row)}
                    >
                      <Trash2Icon className="size-3.5 text-red-500" />
                    </Button>
                  ) : (
                    <span className="shrink-0 text-muted-foreground text-xs">Inherited</span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">No test scope yet. Add entries to use them as the asset coverage denominator.</p>
          )}
        </CardContent>
      </Card>
      {/* Heartbeat */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ActivityIcon className="size-4 text-blue-500" /> Heartbeat
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <div className="text-muted-foreground text-xs">Engine state</div>
            <StatusBadge
              domain="engine"
              value={stats?.engine_mode ?? task?.engine_mode ?? "idle"}
              dot
              className="mt-1"
            />
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Active workers</div>
            <div className="mt-1 font-semibold text-lg tabular-nums">{running.length}</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Last activity</div>
            <div className="mt-1 inline-flex items-center gap-1 text-sm">
              <ClockIcon className="size-3.5" />
              {task?.last_activity ? new Date(task.last_activity).toLocaleTimeString("en-US") : "—"}
            </div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">
              Goals {task?.goals_met ?? 0}/{task?.goals_total ?? 0}
            </div>
            <Progress value={goalsPct} className="mt-2" />
          </div>
          {task?.completed_unix && task.completed_unix > 0 ? (
            <div>
              <div className="text-muted-foreground text-xs">Completed at</div>
              <div className="mt-1 inline-flex items-center gap-1 text-sm">
                <ClockIcon className="size-3.5" />
                {new Date(task.completed_unix * 1000).toLocaleString("en-US")}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Work set */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <TargetIcon className="size-4" /> Active intents
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {running.slice(0, 6).map((i) => (
              <div key={i.id} className="flex items-center gap-2 text-sm">
                <StatusBadge domain="intent" value={i.state} />
                <span className="min-w-0 flex-1 truncate">{i.payload}</span>
              </div>
            ))}
            {running.length === 0 && <p className="text-muted-foreground text-sm">No active intents</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <AlertTriangleIcon className="size-4 text-amber-500" /> Needs attention
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <div className="font-semibold text-2xl text-red-600 tabular-nums">{taskFindings.length}</div>
              <div className="text-muted-foreground text-xs">Confirmed findings</div>
            </div>
            <div>
              <div className="font-semibold text-2xl text-blue-600 tabular-nums">{running.length}</div>
              <div className="text-muted-foreground text-xs">Running</div>
            </div>
            <div>
              <div className="font-semibold text-2xl tabular-nums">{open.length}</div>
              <div className="text-muted-foreground text-xs">Open frontier</div>
            </div>
            <div>
              <div className="font-semibold text-2xl text-red-600 tabular-nums">{blocked.length}</div>
              <div className="text-muted-foreground text-xs">Blocked intents</div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <BugIcon className="size-4 text-red-500" /> Recent findings
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {taskFindings.slice(0, 6).map((f) => (
              <div key={f.id} className="flex items-center gap-2 text-sm">
                <StatusBadge domain="severity" value={f.severity} dot />
                <span className="min-w-0 flex-1 truncate">{f.summary}</span>
              </div>
            ))}
            {taskFindings.length === 0 && <p className="text-muted-foreground text-sm">No findings yet</p>}
          </CardContent>
        </Card>
      </div>

      {/* Blocked intents — 出错/被拦(如 LLM 网络问题)的意图，可一键重跑：置回 open，
          worker 会重新认领、从头再跑（已写回图谱的数据保留）；任务若已终态/暂停会自动复活。 */}
      {blocked.length > 0 && (
        <Card className="border-red-500/30">
          <CardHeader className="flex-row items-center justify-between gap-2 space-y-0">
            <CardTitle className="flex items-center gap-2 text-sm">
              <AlertTriangleIcon className="size-4 text-red-500" /> Blocked / failed intents
              <span className="font-normal text-muted-foreground text-xs">({blocked.length} total; can be rerun)</span>
            </CardTitle>
            <Button size="sm" variant="outline" disabled={rerunning.has("__all__")} onClick={() => void rerunAll()}>
              <RefreshCwIcon className={`size-3.5 ${rerunning.has("__all__") ? "animate-spin" : ""}`} />
              Rerun all
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {blocked.slice(0, 20).map((i) => (
              <div key={i.id} className="flex items-center gap-2 text-sm">
                <StatusBadge domain="intent" value={i.state} />
                <span className="min-w-0 flex-1 truncate">{i.payload}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 shrink-0 px-2 text-xs"
                  disabled={rerunning.has(i.id)}
                  onClick={() => void rerunOne(i.id)}
                >
                  <RefreshCwIcon className={`size-3 ${rerunning.has(i.id) ? "animate-spin" : ""}`} />
                  Rerun
                </Button>
              </div>
            ))}
            {blocked.length > 20 && (
              <p className="text-muted-foreground text-xs">
                Showing the first 20. Select “Rerun all” to process the remaining {blocked.length - 20}.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Stat cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <StatCard label="Open intents" value={open.length} icon={ShieldCheckIcon} sub="Open frontier" />
        <StatCard label="Confirmed findings" value={taskFindings.length} icon={BugIcon} sub="This task" />
        <StatCard label="Total intents" value={intents.length} icon={AlertTriangleIcon} sub="All intents in this task" />
      </div>
    </div>
  );
}

const TASK_RULE_KIND_OPTIONS: { value: AssetInterceptKind; label: string; placeholder: string }[] = [
  { value: "exact_domain", label: "Domain (exact)", placeholder: "example.com" },
  { value: "exact_ip", label: "IP (exact)", placeholder: "203.0.113.10" },
  { value: "exact_url", label: "URL (exact)", placeholder: "https://example.com/login" },
  { value: "fuzzy_domain", label: "Domain (fuzzy)", placeholder: ".example" },
  { value: "fuzzy_ip", label: "IP (fuzzy)", placeholder: "203.0.113." },
  { value: "fuzzy_url", label: "URL (fuzzy)", placeholder: "/admin" },
  { value: "cidr", label: "CIDR range", placeholder: "192.168.0.0/16" },
];

const TASK_RULE_KIND_LABEL: Record<AssetInterceptKind, string> = Object.fromEntries(
  TASK_RULE_KIND_OPTIONS.map((o) => [o.value, o.label]),
) as Record<AssetInterceptKind, string>;

// TaskInterceptRulesCard 在任务详情总览里管理「任务级资产拦截 / 允许规则」：
// 列表 + 新增 + 行内编辑 + 删除 + 启用开关。规则仅本任务生效，不进全局表。
function TaskInterceptRulesCard({ taskId }: { taskId: string }) {
  const [rules, setRules] = React.useState<AssetInterceptRule[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [newAction, setNewAction] = React.useState<"block" | "allow">("block");
  const [newKind, setNewKind] = React.useState<AssetInterceptKind>("fuzzy_domain");
  const [newPattern, setNewPattern] = React.useState("");
  const [newNote, setNewNote] = React.useState("");
  const [editId, setEditId] = React.useState<number | null>(null);
  const [editAction, setEditAction] = React.useState<"block" | "allow">("block");
  const [editKind, setEditKind] = React.useState<AssetInterceptKind>("fuzzy_domain");
  const [editPattern, setEditPattern] = React.useState("");
  const [editNote, setEditNote] = React.useState("");

  const load = React.useCallback(async () => {
    try {
      setRules(await api.taskInterceptRules(taskId));
    } catch {
      // 忽略瞬时错误
    }
  }, [taskId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    if (!newPattern.trim()) return;
    setBusy(true);
    setErr("");
    try {
      await api.createTaskInterceptRule(taskId, {
        action: newAction,
        kind: newKind,
        pattern: newPattern.trim(),
        note: newNote.trim(),
        enabled: true,
      });
      setNewPattern("");
      setNewNote("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function startEdit(r: AssetInterceptRule) {
    setEditId(r.id);
    setEditAction(r.action ?? "block");
    setEditKind(r.kind);
    setEditPattern(r.pattern);
    setEditNote(r.note);
    setErr("");
  }

  async function saveEdit(r: AssetInterceptRule) {
    if (!editPattern.trim()) return;
    setBusy(true);
    setErr("");
    try {
      await api.updateTaskInterceptRule(taskId, r.id, {
        action: editAction,
        kind: editKind,
        pattern: editPattern.trim(),
        note: editNote.trim(),
        enabled: r.enabled,
      });
      setEditId(null);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(r: AssetInterceptRule) {
    setRules((prev) => prev.filter((x) => x.id !== r.id));
    try {
      await api.deleteTaskInterceptRule(taskId, r.id);
    } catch {
      await load();
    }
  }

  async function toggle(r: AssetInterceptRule) {
    setRules((prev) => prev.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)));
    try {
      await api.toggleTaskInterceptRule(taskId, r.id, !r.enabled);
    } catch {
      await load();
    }
  }

  const placeholder = TASK_RULE_KIND_OPTIONS.find((o) => o.value === newKind)?.placeholder ?? "";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheckIcon className="size-4 text-sky-500" /> Task-level asset block / allow rules
          <span className="font-normal text-muted-foreground text-xs">
            (Task-only, not global; block rules are checked before allow rules, {rules.length} total)
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {/* 新增表单 */}
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect size="sm" value={newAction} onChange={(e) => setNewAction(e.target.value as "block" | "allow")}>
            <NativeSelectOption value="block">Block</NativeSelectOption>
            <NativeSelectOption value="allow">Allow</NativeSelectOption>
          </NativeSelect>
          <NativeSelect size="sm" value={newKind} onChange={(e) => setNewKind(e.target.value as AssetInterceptKind)}>
            {TASK_RULE_KIND_OPTIONS.map((o) => (
              <NativeSelectOption key={o.value} value={o.value}>
                {o.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Input
            className="h-7 min-w-56 flex-1 text-sm"
            placeholder={placeholder}
            value={newPattern}
            onChange={(e) => setNewPattern(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void add();
            }}
            disabled={busy}
          />
          <Input
            className="h-7 w-36 text-sm"
            placeholder="Note (optional)"
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            disabled={busy}
          />
          <Button size="sm" variant="outline" disabled={busy || !newPattern.trim()} onClick={() => void add()}>
            <PlusIcon className="size-3.5" /> Add
          </Button>
          {err && <span className="text-red-500 text-xs">{err}</span>}
        </div>
        {/* 规则列表 */}
        {rules.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {rules.map((r) =>
              editId === r.id ? (
                <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5">
                  <NativeSelect
                    size="sm"
                    value={editAction}
                    onChange={(e) => setEditAction(e.target.value as "block" | "allow")}
                  >
                    <NativeSelectOption value="block">Block</NativeSelectOption>
                    <NativeSelectOption value="allow">Allow</NativeSelectOption>
                  </NativeSelect>
                  <NativeSelect
                    size="sm"
                    value={editKind}
                    onChange={(e) => setEditKind(e.target.value as AssetInterceptKind)}
                  >
                    {TASK_RULE_KIND_OPTIONS.map((o) => (
                      <NativeSelectOption key={o.value} value={o.value}>
                        {o.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <Input
                    className="h-7 min-w-56 flex-1 text-sm"
                    value={editPattern}
                    onChange={(e) => setEditPattern(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveEdit(r);
                      if (e.key === "Escape") setEditId(null);
                    }}
                    disabled={busy}
                    autoFocus
                  />
                  <Input
                    className="h-7 w-36 text-sm"
                    placeholder="Note (optional)"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    disabled={busy}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5"
                    disabled={busy || !editPattern.trim()}
                    onClick={() => void saveEdit(r)}
                  >
                    <CheckIcon className="size-3.5 text-emerald-500" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5"
                    disabled={busy}
                    onClick={() => setEditId(null)}
                  >
                    <XIcon className="size-3.5" />
                  </Button>
                </div>
              ) : (
                <div key={r.id} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${
                      r.action === "allow"
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "bg-red-500/15 text-red-600 dark:text-red-400"
                    }`}
                  >
                    {r.action === "allow" ? "Allow" : "Block"}
                  </span>
                  <span className="shrink-0 text-muted-foreground text-xs">{TASK_RULE_KIND_LABEL[r.kind]}</span>
                  <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-0.5 text-xs">{r.pattern}</code>
                  {r.note && (
                    <span className="max-w-[120px] shrink-0 truncate text-muted-foreground text-xs">{r.note}</span>
                  )}
                  <Switch checked={r.enabled} onCheckedChange={() => void toggle(r)} />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5"
                    disabled={busy}
                    onClick={() => startEdit(r)}
                  >
                    <PencilIcon className="size-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5"
                    disabled={busy}
                    onClick={() => void remove(r)}
                  >
                    <Trash2Icon className="size-3.5 text-red-500" />
                  </Button>
                </div>
              ),
            )}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            No task-level rules. A matching block rule prevents testing. Allow rules act as an allowlist: when configured, only matching assets can be tested.
          </p>
        )}
      </CardContent>
    </Card>
  );
}


// ── 出口回执（issue #39）──
// 展示的是任务构建 Agent 时实际注入的出口快照，不是当前系统设置，也不是
// 目标侧实际观测值；卡片只读，不提供任何开关或写操作。
const EGRESS_KIND_LABEL: Record<string, string> = {
  recording_proxy: "Recording proxy",
  proxy_pool: "Proxy pool",
  global_proxy: "Global proxy",
  direct: "Direct",
  strict_block: "Strict egress block",
};

const UA_CLASS_LABEL: Record<string, string> = {
  platform_fixed: "Platform-fixed",
  runtime_default: "Runtime default",
  tool_own: "Tool-provided",
};

// 与系统设置 → 代理池页的 STRATEGY_LABEL 保持一致，回执不直接暴露内部枚举串。
const POOL_STRATEGY_LABEL: Record<string, string> = {
  round_robin: "Weighted round-robin",
  sticky_host: "Sticky by target (fixed egress per target)",
  sticky_host_random: "Sticky by target (random on first request)",
  random: "Random",
};

function poolStrategyText(strategy?: string): string {
  if (!strategy) return "Unknown";
  return POOL_STRATEGY_LABEL[strategy] ?? strategy;
}

function egressBadgeVariant(kind: string): "secondary" | "destructive" | "outline" {
  if (kind === "direct" || kind === "strict_block") return "destructive";
  if (kind === "recording_proxy" || kind === "proxy_pool" || kind === "global_proxy") return "secondary";
  return "outline";
}

function egressAddressText(snapshot: TaskEgressSnapshot): string {
  const r = snapshot.egress;
  if (r.kind === "direct") return "— (direct; platform IP)";
  if (r.kind === "strict_block") return "Direct fallback disabled (target request fails immediately)";
  if (!r.parse_ok) return "Proxy address could not be parsed (redacted)";
  return r.address || "—";
}

// SRC/众测 program profile 卡（v0.4.112）：任务级元数据，默认未配置=零行为变化。
// 保存后 invalidate agent bundle，下一次 planner/worker 装配生效；运行中的 run 不中断。
function TaskProgramProfileCard({ taskId }: { taskId: string }) {
  type Form = {
    platform: string;
    handle: string;
    scope: string;
    excluded: string;
    scanners: string;
    rps: string;
    dryRun: boolean;
    allowRace: boolean;
    allowedHosts: string;
    deniedHosts: string;
    windowStart: string;
    windowEnd: string;
    timezone: string;
    maxConcurrent: string;
  };
  const empty: Form = {
    platform: "", handle: "", scope: "", excluded: "", scanners: "", rps: "", dryRun: false, allowRace: false,
    allowedHosts: "", deniedHosts: "", windowStart: "", windowEnd: "", timezone: "", maxConcurrent: "",
  };
  const fromProfile = (p: ProgramProfile | null): Form => ({
    platform: p?.platform ?? "",
    handle: p?.handle ?? "",
    scope: (p?.scope ?? []).join("\n"),
    excluded: (p?.excluded ?? []).join("\n"),
    scanners: (p?.scanners_allowed ?? []).join(", "),
    rps: p?.rps ? String(p.rps) : "",
    dryRun: !!p?.dry_run,
    allowRace: !!p?.allow_race,
    allowedHosts: (p?.allowed_hosts ?? []).join("\n"),
    deniedHosts: (p?.denied_hosts ?? []).join("\n"),
    windowStart: p?.window_start ?? "",
    windowEnd: p?.window_end ?? "",
    timezone: p?.timezone ?? "",
    maxConcurrent: p?.max_concurrent ? String(p.max_concurrent) : "",
  });
  const splitLines = (s: string) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const splitList = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

  const [form, setForm] = React.useState<Form>(empty);
  const [saved, setSaved] = React.useState<ProgramProfile | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    api.taskProgramProfile(taskId)
      .then((r) => {
        if (!alive) return;
        setSaved(r.profile);
        setForm(fromProfile(r.profile));
        setError(false);
      })
      .catch(() => { if (alive) setError(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [taskId]);

  async function persist(profile: ProgramProfile) {
    setSaving(true);
    try {
      const r = await api.saveTaskProgramProfile(taskId, profile);
      setSaved(r.profile);
      setForm(fromProfile(r.profile));
      toast.success(r.profile ? "Program profile saved" : "Program profile cleared");
    } catch (e) {
      toast.error(`Failed to save: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  function save() {
    const rps = form.rps.trim() ? Number(form.rps) : 0;
    if (!Number.isFinite(rps) || rps < 0 || rps > 100) {
      toast.error("RPS must be between 0 and 100");
      return;
    }
    const maxConcurrent = form.maxConcurrent.trim() ? Number(form.maxConcurrent) : 0;
    if (!Number.isFinite(maxConcurrent) || maxConcurrent < 0 || maxConcurrent > 32) {
      toast.error("Concurrency limit must be between 0 and 32");
      return;
    }
    void persist({
      platform: form.platform.trim(),
      handle: form.handle.trim(),
      scope: splitLines(form.scope),
      excluded: splitLines(form.excluded),
      scanners_allowed: splitList(form.scanners),
      allow_race: form.allowRace,
      dry_run: form.dryRun,
      rps,
      allowed_hosts: splitLines(form.allowedHosts),
      denied_hosts: splitLines(form.deniedHosts),
      window_start: form.windowStart,
      window_end: form.windowEnd,
      timezone: form.timezone.trim(),
      max_concurrent: maxConcurrent,
    });
  }

  const configured = !!saved && (saved.platform || saved.handle || saved.scope?.length ||
    saved.excluded?.length || saved.scanners_allowed?.length || saved.allow_race || saved.dry_run ||
    saved.rps || saved.allowed_hosts?.length || saved.denied_hosts?.length ||
    saved.window_start || saved.max_concurrent);
  const platformLabel: Record<string, string> = {
    hackerone: "HackerOne", bugcrowd: "Bugcrowd", intigriti: "Intigriti", yeswehack: "YesWeHack", other: "Other",
  };

  return (
    <Card>
      <Collapsible>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <TargetIcon className="size-4 text-primary" /> Bug bounty program profile
            <Badge variant="outline">Task-level</Badge>
            {configured ? (
              <>
                {saved?.platform ? <Badge variant="secondary">{platformLabel[saved.platform] ?? saved.platform}</Badge> : null}
                {saved?.handle ? <span className="text-muted-foreground text-sm">{saved.handle}</span> : null}
                {saved?.rps ? <Badge variant="secondary">{saved.rps} req/s</Badge> : null}
                {saved?.dry_run ? <Badge variant="destructive">dry-run</Badge> : null}
                {saved?.allow_race ? <Badge variant="secondary">Race conditions allowed</Badge> : null}
                {saved?.window_start ? <Badge variant="outline">{saved.window_start}-{saved.window_end}</Badge> : null}
              </>
            ) : (
              <span className="text-muted-foreground text-sm">Not configured (no change to current behavior)</span>
            )}
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="ml-auto h-7 gap-1 px-2">
                <ChevronDownIcon className="size-3.5" /> Configure
              </Button>
            </CollapsibleTrigger>
          </CardTitle>
          <CardDescription>
            Configure the platform/handle, public scope, exclusions, allowed scanners, target RPS, and dry-run mode. Changes apply the next time agents are initialized and do not interrupt running tasks.
          </CardDescription>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="flex flex-col gap-4">
            {loading ? <p className="text-muted-foreground text-sm">Loading…</p> : null}
            {error ? <p className="text-destructive text-sm">Failed to load. Retry or enter values and save.</p> : null}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Platform</span>
                <NativeSelect value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
                  <NativeSelectOption value="">Not specified</NativeSelectOption>
                  <NativeSelectOption value="hackerone">HackerOne</NativeSelectOption>
                  <NativeSelectOption value="bugcrowd">Bugcrowd</NativeSelectOption>
                  <NativeSelectOption value="intigriti">Intigriti</NativeSelectOption>
                  <NativeSelectOption value="yeswehack">YesWeHack</NativeSelectOption>
                  <NativeSelectOption value="other">Other</NativeSelectOption>
                </NativeSelect>
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Program handle</span>
                <Input value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} placeholder="acme" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Target RPS (0 = unlimited)</span>
                <Input
                  type="number" min={0} max={100} step="0.1"
                  value={form.rps}
                  onChange={(e) => setForm({ ...form, rps: e.target.value })}
                  placeholder="2"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Allowed scanners (comma-separated)</span>
                <Input
                  value={form.scanners}
                  onChange={(e) => setForm({ ...form, scanners: e.target.value })}
                  placeholder="nuclei, httpx"
                />
              </label>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Public program scope (one per line; context only)</span>
                <Textarea rows={3} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} placeholder="example.com" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Excluded (one per line; never test these)</span>
                <Textarea rows={3} value={form.excluded} onChange={(e) => setForm({ ...form, excluded: e.target.value })} placeholder="admin.example.com" />
              </label>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Native HTTP allowlist (one host per line; supports *.example.com; blank = unlimited)</span>
                <Textarea rows={3} value={form.allowedHosts} onChange={(e) => setForm({ ...form, allowedHosts: e.target.value })} placeholder="example.com or *.api.example.com" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Native HTTP denylist (one host per line; takes precedence over allowlist)</span>
                <Textarea rows={3} value={form.deniedHosts} onChange={(e) => setForm({ ...form, deniedHosts: e.target.value })} placeholder="admin.example.com" />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Test window start (HH:MM)</span>
                <Input type="time" value={form.windowStart} onChange={(e) => setForm({ ...form, windowStart: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Test window end (HH:MM)</span>
                <Input type="time" value={form.windowEnd} onChange={(e) => setForm({ ...form, windowEnd: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Time zone (IANA; blank = server local)</span>
                <Input value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} placeholder="Asia/Shanghai" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-muted-foreground text-xs">Native HTTP concurrency limit (0 = unlimited)</span>
                <Input type="number" min={0} max={32} value={form.maxConcurrent} onChange={(e) => setForm({ ...form, maxConcurrent: e.target.value })} placeholder="4" />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.dryRun} onCheckedChange={(v) => setForm({ ...form, dryRun: v })} />
                Dry run (native http_request rejects write methods)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.allowRace} onCheckedChange={(v) => setForm({ ...form, allowRace: v })} />
                Allow race conditions
              </label>
              <div className="ml-auto flex gap-2">
                <Button variant="outline" size="sm" onClick={() => { setForm(empty); void persist({}); }} disabled={saving}>
                  Clear
                </Button>
                <Button size="sm" onClick={() => void save()} disabled={saving || loading}>
                  {saving ? "Saving…" : "Save"}
                </Button>
              </div>
            </div>
            <p className="text-muted-foreground text-xs">
              Program scope does not replace authorization scope: the actual testable range is still defined by task scope and constraints; excluded entries must never be tested.
              RPS, dry-run, host allow/deny lists, time windows, and concurrency limits are enforced only for native http_request/session_login.
              Bash/MCP has no unified request entry point, so these settings are not a complete enforcement boundary for those tools.
            </p>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

function TaskEgressCard({ taskId, status }: { taskId: string; status?: string }) {
  const [data, setData] = React.useState<TaskEgressResponse | null>(null);
  const [error, setError] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    setBusy(true);
    try {
      const resp = await api.taskEgress(taskId);
      setData(resp);
      setError(false);
    } catch {
      // 回执失败不影响其它卡片；保留上次成功值，等待下一次触发。
      setError(true);
    } finally {
      setBusy(false);
    }
  }, [taskId]);

  React.useEffect(() => {
    void load();
    // 快照在 Agent bundle 装配时写入；任务刚转 running 时首取可能早于落库。
    // 仅在「运行中且尚无回执」时低频重试，不做常态轮询。
    if (data?.built || status !== "running") return;
    const timer = setInterval(() => void load(), 10000);
    return () => clearInterval(timer);
  }, [load, status, data?.built]);

  // compatible=false 时后端没有给出 snapshot（格式不可理解），前端必须停在
  // 「无法显示」而不是拿 undefined 去解结构。
  const snapshot = data?.built && data.compatible !== false ? data.snapshot : undefined;
  const fixedUAs = snapshot?.ua?.surfaces?.filter((s) => s.class === "platform_fixed" && s.value) ?? [];
  const runtimeUAs = snapshot?.ua?.surfaces?.filter((s) => s.class === "runtime_default") ?? [];
  const fixedValues = Array.from(new Set(fixedUAs.map((s) => s.value).filter(Boolean)));
  const singleFixedUA = fixedValues.length === 1 ? fixedValues[0] ?? "" : "";
  const chrome = singleFixedUA ? singleFixedUA.match(/Chrome\/[\d.]+/)?.[0] ?? singleFixedUA : "";
  const capturedAt = snapshot?.captured_at ? new Date(snapshot.captured_at).toLocaleString("en-US") : "";
  const captureLabel = !snapshot
    ? "—"
    : snapshot.capture.enabled
      ? snapshot.capture.effective
        ? "On (listener healthy)"
        : snapshot.capture.injected
          ? "On (listener not ready)"
          : "On (recording proxy unavailable)"
      : "Off";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <GlobeIcon className="size-4 text-primary" /> Egress receipt
          <Badge variant="outline">Read only</Badge>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-7 gap-1 px-2"
            disabled={busy}
            onClick={() => void load()}
          >
            <RefreshCwIcon className={busy ? "size-3.5 animate-spin" : "size-3.5"} /> Refresh
          </Button>
        </CardTitle>
        <CardDescription>
          Snapshot of the egress configuration injected when the task was built (not live). System setting changes appear after agents are rebuilt.
          {capturedAt ? ` Built at ${capturedAt}.` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {!data && !error && <p className="text-muted-foreground text-sm">Loading…</p>}
        {!data && error && <p className="text-muted-foreground text-sm">Receipt unavailable. Try again later.</p>}
        {data && !data.built && (
          <p className="text-muted-foreground text-sm">
            No build snapshot recorded yet. It is generated when agents are built for the task's first run; archived and restored tasks get a new snapshot on their next run.
          </p>
        )}
        {data && data.built && data.compatible === false && (
          <p className="text-muted-foreground text-sm">
            {data.reason === "unsupported_schema_version"
              ? `This receipt was written by a newer platform version (schema v${data.schema_version ?? "?"}) and cannot be parsed here. Upgrade the platform to view it.`
              : "Receipt data is malformed and cannot be displayed."}
          </p>
        )}
        {snapshot && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="font-medium text-muted-foreground text-xs">Egress type</div>
                <div>
                  <Badge variant={egressBadgeVariant(snapshot.egress.kind)}>
                    {EGRESS_KIND_LABEL[snapshot.egress.kind] ?? snapshot.egress.kind}
                  </Badge>
                </div>
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="font-medium text-muted-foreground text-xs">Egress address</div>
                <code className="block truncate font-mono text-xs" title={egressAddressText(snapshot)}>
                  {egressAddressText(snapshot)}
                </code>
                {snapshot.egress.has_auth && (
                  <span className="text-muted-foreground text-xs">Credentials present (redacted; username and password are hidden)</span>
                )}
                {snapshot.egress.kind === "proxy_pool" && (
                  <span className="text-muted-foreground text-xs">
                    Rotation: {poolStrategyText(snapshot.pool.strategy)} · Available: {snapshot.pool.available}
                  </span>
                )}
                {snapshot.egress.kind === "recording_proxy" && (
                  <span className="text-muted-foreground text-xs">Local recording proxy (loopback); see the upstream policy below</span>
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="font-medium text-muted-foreground text-xs">Traffic capture</div>
                <div>
                  <Badge variant="outline">{captureLabel}</Badge>
                </div>
                {snapshot.capture.note && (
                  <span
                    className={
                      snapshot.capture.effective
                        ? "text-muted-foreground text-xs"
                        : "text-xs text-amber-600 dark:text-amber-500"
                    }
                  >
                    {snapshot.capture.note}
                  </span>
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="font-medium text-muted-foreground text-xs">Default user agent</div>
                <div className="truncate text-sm" title={singleFixedUA || undefined}>
                  {chrome || (fixedValues.length > 1 ? "See details" : "Runtime-determined")}
                </div>
                <span className="text-muted-foreground text-xs">
                  {runtimeUAs.length} execution surface(s) use runtime defaults · No task-level override
                </span>
              </div>
            </div>
            {snapshot.upstream && (
              <div className="flex flex-col gap-1 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-medium">Upstream (declared policy, not actual egress)</span>
                  <Badge variant={egressBadgeVariant(snapshot.upstream.kind)}>
                    {EGRESS_KIND_LABEL[snapshot.upstream.kind] ?? snapshot.upstream.kind}
                  </Badge>
                  {snapshot.upstream.kind === "proxy_pool" && (
                    <span className="text-muted-foreground">
                      Rotation: {poolStrategyText(snapshot.pool.strategy)} · Available: {snapshot.pool.available}
                    </span>
                  )}
                </div>
                {snapshot.upstream.address && (
                  <code className="truncate font-mono text-xs" title={snapshot.upstream.address}>
                    {snapshot.upstream.address}
                  </code>
                )}
                {snapshot.upstream.note && (
                  <span className="text-muted-foreground text-xs">{snapshot.upstream.note}</span>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
              <span>Actual egress IP: not observable at build time (declared policy only; IP-level attribution pending in #25)</span>
              {!snapshot.roles_uniform && (
                <Badge variant="destructive">Egress differs across the three roles (proxy pool rotates or randomizes)</Badge>
              )}
            </div>
            <Collapsible>
              <CollapsibleTrigger className="flex items-center gap-1 text-muted-foreground text-xs hover:text-foreground">
                <ChevronDownIcon className="size-3.5" /> Details (three-role egress / user-agent declarations)
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-2 flex flex-col gap-3">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-muted-foreground">
                        <th className="py-1 pr-3 text-left font-medium">Role</th>
                        <th className="py-1 pr-3 text-left font-medium">Egress</th>
                        <th className="py-1 text-left font-medium">Address</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(snapshot.roles ?? []).map((r) => (
                        <tr key={r.role} className="border-t">
                          <td className="py-1 pr-3">{r.role}</td>
                          <td className="py-1 pr-3">
                            <Badge variant={egressBadgeVariant(r.kind)}>
                              {EGRESS_KIND_LABEL[r.kind] ?? r.kind}
                            </Badge>
                          </td>
                          <td className="max-w-[18rem] truncate py-1 font-mono" title={r.address || "—"}>
                            {r.kind === "direct" ? "— (direct)" : !r.parse_ok ? "Address could not be parsed" : r.address || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-col gap-2">
                  <div className="font-medium text-xs">Additional execution surfaces (outside the three-role bundle)</div>
                  <div className="text-muted-foreground text-xs">{snapshot.platform_surfaces?.note}</div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-muted-foreground">
                          <th className="py-1 pr-3 text-left font-medium">Execution surface</th>
                          <th className="py-1 pr-3 text-left font-medium">Egress resolution</th>
                          <th className="py-1 text-left font-medium">Override / notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(snapshot.platform_surfaces?.surfaces ?? []).map((s) => (
                          <tr key={s.id} className="border-t">
                            <td className="py-1 pr-3">{s.id}</td>
                            <td className="py-1 pr-3">
                              {s.egress === "live_proxy_addr" ? "Resolved on every call" : s.egress}
                            </td>
                            <td className="py-1">
                              {s.override?.length ? `${s.override.join(" / ")} · ` : ""}
                              {s.note ?? ""}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <div className="text-muted-foreground text-xs">
                    {snapshot.ua?.note ?? ""} Platform-fixed user agents apply to {fixedUAs.length} execution surface(s); {runtimeUAs.length}{" "}
                    use runtime defaults.
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-muted-foreground">
                          <th className="py-1 pr-3 text-left font-medium">Execution surface</th>
                          <th className="py-1 pr-3 text-left font-medium">Class</th>
                          <th className="py-1 pr-3 text-left font-medium">Default</th>
                          <th className="py-1 text-left font-medium">Override</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(snapshot.ua?.surfaces ?? []).map((s) => (
                          <tr key={s.id} className="border-t">
                            <td className="py-1 pr-3">{s.id}</td>
                            <td className="py-1 pr-3">{UA_CLASS_LABEL[s.class] ?? s.class}</td>
                            <td
                              className="max-w-[18rem] truncate py-1 pr-3 font-mono"
                              title={s.value || s.note || "Runtime-determined"}
                            >
                              {s.value || s.note || "Runtime-determined"}
                            </td>
                            <td className="py-1">{s.override?.length ? s.override.join(" / ") : "None"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="text-muted-foreground text-xs">
                    Receipt schema v{snapshot.schema_version}
                    {snapshot.build_version ? ` · Build ${snapshot.build_version}` : ""} · No task-level user-agent override
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// TaskAuthCard 显示任务级登录凭据摘要，并提供一次真实登录自检（后端发真实请求，
// 回显只含状态码/命中说明，不含密码）。未配置凭据时整卡不渲染。
function TaskAuthCard({ taskId }: { taskId: string }) {
  const [cfg, setCfg] = React.useState<TaskAuthConfigView | null>(null);
  const [creds, setCreds] = React.useState<TaskCredential[]>([]);
  const [result, setResult] = React.useState<AuthCheckResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<TaskCredential | null>(null);
  const [checkingId, setCheckingId] = React.useState<number | null>(null);

  const load = React.useCallback(async () => {
    try {
      const [t, list] = await Promise.all([api.task(taskId), api.taskCredentials(taskId).catch(() => ({ credentials: [] }))]);
      setCfg(t.auth_config ?? null);
      setCreds(list.credentials);
    } catch {
      // transient errors leave the last successful view in place
    }
  }, [taskId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const checkLegacy = async () => {
    setBusy(true);
    try {
      setResult(await api.taskAuthCheck(taskId));
    } catch (e) {
      setResult({ ok: false, matched: false, detail: (e as Error).message, elapsed_ms: 0, checked_at: "" });
    } finally {
      setBusy(false);
    }
  };

  const checkCredential = async (c: TaskCredential) => {
    setCheckingId(c.id);
    try {
      const r = await api.checkTaskCredential(taskId, c.id);
      setCreds((prev) => prev.map((x) => (x.id === c.id ? r.credential : x)));
      toast.success(`Credential ${c.role}: ${r.result.detail}`);
    } catch (e) {
      toast.error(`Self-check failed: ${(e as Error).message}`);
    } finally {
      setCheckingId(null);
    }
  };

  const removeCredential = async (c: TaskCredential) => {
    if (!window.confirm(`Delete credential "${c.role}"?`)) return;
    try {
      await api.deleteTaskCredential(taskId, c.id);
      setCreds((prev) => prev.filter((x) => x.id !== c.id));
      toast.success("Credential deleted");
    } catch (e) {
      toast.error(`Failed to delete: ${(e as Error).message}`);
    }
  };

  const statusBadge = (s: string) => {
    if (s === "ok") return <Badge variant="secondary">Available</Badge>;
    if (s === "locked") return <Badge variant="destructive">Locked</Badge>;
    if (s === "failed") return <Badge variant="destructive">Failed</Badge>;
    return <Badge variant="outline">Not verified</Badge>;
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <KeyRoundIcon className="size-4 text-primary" /> Target login credentials
          {creds.length > 0 ? <Badge variant="secondary">Multiple roles · {creds.length}</Badge> : null}
          {creds.length === 0 && cfg?.enabled ? <Badge variant="outline">Legacy single account</Badge> : null}
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            Add role
          </Button>
          {creds.length === 0 && cfg?.enabled ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void checkLegacy()}>
              {busy ? "Checking…" : "Test login"}
            </Button>
          ) : null}
        </CardTitle>
        <CardDescription>
          {creds.length > 0
            ? "Multi-role credential pool: workers see only the credential ID, role, and health status. The platform resolves secrets for session_login; repeated authentication failures trigger an automatic lockout."
            : cfg?.enabled
              ? `Legacy single account: ${cfg.method} ${cfg.login_url} · Username ${cfg.username || "—"}${cfg.has_password ? " · Password saved (not displayed)" : ""}${cfg.has_totp ? " · TOTP configured" : ""}`
              : "No login credentials configured. Add multiple roles such as admin, user_a, or user_b for access-control comparisons."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {creds.length > 0 ? (
          <div className="flex flex-col gap-2">
            {creds.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2.5">
                <span className="font-mono text-xs text-muted-foreground">#{c.id}</span>
                <span className="font-medium">{c.role}</span>
                {statusBadge(c.status)}
                <span className="text-muted-foreground text-xs">
                  {c.auth_mode || "form"} · {c.method} {c.login_url}
                </span>
                {c.last_error ? (
                  <span className="max-w-full truncate text-destructive text-xs" title={c.last_error}>
                    {c.last_error}
                  </span>
                ) : null}
                <div className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" disabled={checkingId === c.id} onClick={() => void checkCredential(c)}>
                    {checkingId === c.id ? "Checking…" : "Self-check"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditing(c);
                      setDialogOpen(true);
                    }}
                  >
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void removeCredential(c)}>
                    Delete
                  </Button>
                </div>
              </div>
            ))}
            {cfg?.enabled ? (
              <p className="text-muted-foreground text-xs">
                When a multi-role pool exists, the legacy single-account configuration is not provided to workers. You can remove the legacy configuration once the pool is stable.
              </p>
            ) : null}
          </div>
        ) : cfg?.enabled && result ? (
          <div className="text-sm">
            <span className={result.ok ? "text-emerald-600" : "text-red-600"}>
              {result.ok ? "Login successful" : "Login unsuccessful"}
            </span>
            <span className="text-muted-foreground">
              {" "}
              · {result.detail} · {result.elapsed_ms}ms
            </span>
          </div>
        ) : null}
      </CardContent>

      <TaskCredentialDialog
        open={dialogOpen}
        taskId={taskId}
        credential={editing}
        onOpenChange={setDialogOpen}
        onSaved={(c) => {
          setCreds((prev) => {
            const idx = prev.findIndex((x) => x.id === c.id);
            if (idx < 0) return [...prev, c];
            return prev.map((x) => (x.id === c.id ? c : x));
          });
        }}
      />
    </Card>
  );
}


// TaskArtifactsCard 任务证据附件（v0.4.9 起；v0.4.15 交互重做）：
// 默认折叠；缩略图走服务端 480px 缩略图（一次拉几十张 3MB 原图会导致部分
// 加载失败）；悬停轻微放大；点击弹层看原图；下载走独立按钮。
function TaskArtifactsCard({ taskId }: { taskId: string }) {
  const [list, setList] = React.useState<TaskArtifact[]>([]);
  const [scanning, setScanning] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const [preview, setPreview] = React.useState<TaskArtifact | null>(null);
  const [dataPreview, setDataPreview] = React.useState<TaskArtifact | null>(null);
  const [broken, setBroken] = React.useState<Record<number, boolean>>({});
  // v0.4.20：历史/任务级图片批量归属到漏洞。
  const [selected, setSelected] = React.useState<number[]>([]);
  const [findings, setFindings] = React.useState<Finding[]>([]);
  const [assignTo, setAssignTo] = React.useState("0");
  const [assigning, setAssigning] = React.useState(false);
  // v0.4.21：文档预览与筛选。
  const [filter, setFilter] = React.useState<"all" | "image" | "document" | "data" | "file">("all");
  const [docPreview, setDocPreview] = React.useState<{ artifact: TaskArtifact; page: number } | null>(null);
  const load = React.useCallback(
    (alive: { v: boolean }) =>
      api
        .taskArtifacts(taskId)
        .then((items) => {
          if (alive.v) setList(items);
        })
        .catch(() => {}),
    [taskId],
  );
  React.useEffect(() => {
    const alive = { v: true };
    void load(alive);
    return () => {
      alive.v = false;
    };
  }, [load]);
  React.useEffect(() => {
    if (!expanded) return;
    let alive = true;
    api
      .findings(taskId)
      .then((fs) => {
        if (alive) setFindings(fs);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [expanded, taskId]);
  const findingOptions = findings
    .filter((f) => f.finding_id && /^\d+$/.test(String(f.finding_id)))
    .map((f) => ({ id: String(f.finding_id), label: `#${f.finding_id} ${f.name || f.vulnclass}` }));
  const toggleSelected = (id: number) =>
    setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const applyAssignment = async () => {
    if (selected.length === 0) return;
    setAssigning(true);
    try {
      for (const id of selected) {
        await api.updateTaskArtifact(taskId, id, Number(assignTo));
      }
      toast.success(`Updated assignment for ${selected.length} item(s)`);
      setSelected([]);
      await load({ v: true });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setAssigning(false);
    }
  };
  const [deleting, setDeleting] = React.useState(false);
  // #50：触顶后释放配额的入口——删除所选附件（DB 记录 + 落盘文件），带二次确认。
  const deleteSelected = async () => {
    if (selected.length === 0) return;
    setDeleting(true);
    try {
      let freed = 0;
      for (const id of selected) {
        const r = await api.deleteTaskArtifact(taskId, id);
        freed += r.freed_bytes ?? 0;
      }
      toast.success(`Deleted ${selected.length} attachment(s), freeing ${(freed / (1024 * 1024)).toFixed(1)} MB`);
      setSelected([]);
      await load({ v: true });
    } catch (e) {
      toast.error(`Failed to delete: ${(e as Error).message}`);
      await load({ v: true });
    } finally {
      setDeleting(false);
      setConfirmDeleteOpen(false);
    }
  };
  const scan = async () => {
    setScanning(true);
    try {
      const r = await api.scanTaskArtifacts(taskId);
      toast.success(`Registered ${r.added} additional image(s) (skipped ${r.skipped}; over limit ${r.truncated})`);
      await load({ v: true });
      setExpanded(true);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setScanning(false);
    }
  };
  const images = list.filter((a) => a.kind === "image");
  const isDoc = (a: TaskArtifact) =>
    ["document", "spreadsheet", "presentation", "pdf"].includes(a.kind) ||
    /\.(docx?|xlsx?|pptx?|pdf|odt|ods|odp|rtf)$/i.test(a.name);
  const isDataFile = (a: TaskArtifact) =>
    ["data", "log"].includes(a.kind) ||
    /\.(json|jsonl|ndjson|csv|tsv|txt|log|out|diff)$/i.test(a.name);
  const documents = list.filter((a) => a.kind !== "image" && isDoc(a) && !isDataFile(a));
  const dataFiles = list.filter((a) => a.kind !== "image" && isDataFile(a));
  const files = list.filter((a) => a.kind !== "image" && !isDoc(a) && !isDataFile(a));
  const docLabel = (a: TaskArtifact) => {
    const ext = (a.name.split(".").pop() || "").toLowerCase();
    if (["doc", "docx", "odt", "rtf"].includes(ext) || a.kind === "document") return "Word";
    if (["xls", "xlsx", "ods", "csv"].includes(ext) || a.kind === "spreadsheet") return "Excel/CSV";
    if (["ppt", "pptx", "odp"].includes(ext) || a.kind === "presentation") return "PPT";
    if (ext === "pdf" || a.kind === "pdf") return "PDF";
    return a.kind;
  };
  const fmtSize = (n: number) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);
  const thumbUrl = (id: number) => `${api.artifactUrl(taskId, id)}?thumb=1`;
  const fullUrl = (id: number) => api.artifactUrl(taskId, id);
  const downloadUrl = (id: number) => `${api.artifactUrl(taskId, id)}?download=1`;
  const previewUrl = (id: number, page: number) => api.artifactPreviewUrl(taskId, id, page);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = React.useState(false);
  const [autoBinding, setAutoBinding] = React.useState(false);
  const autoBind = async () => {
    setAutoBinding(true);
    try {
      const r = await api.artifactsAutoBind(taskId);
      if (r.bound > 0) {
        toast.success(`Auto-assigned ${r.bound} data evidence item(s) to findings${r.skipped ? ` (${r.skipped} skipped due to ambiguity or missing host details)` : ""}`);
        await load({ v: true });
      } else {
        toast.info("No data evidence could be assigned automatically (missing host details or ambiguous finding matches).");
      }
    } catch (e) {
      toast.error(`Auto-assignment failed: ${(e as Error).message}`);
    } finally {
      setAutoBinding(false);
    }
  };
  const regeneratePreview = async (a: TaskArtifact) => {
    try {
      await api.regenerateArtifactPreview(taskId, a.id);
      toast.success("Preview generation started. The list will refresh automatically.");
      await load({ v: true });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  // 有文档在生成时自动轮询，完成后无需手动刷新。
  React.useEffect(() => {
    if (!expanded || !list.some((a) => a.preview_state === "pending")) return;
    const t = window.setInterval(() => {
      void load({ v: true });
    }, 4000);
    return () => window.clearInterval(t);
  }, [expanded, list, load]);
  const filterChips: { key: typeof filter; label: string }[] = [
    { key: "all", label: `All ${list.length}` },
    { key: "image", label: `Images ${images.length}` },
    { key: "document", label: `Documents ${documents.length}` },
    { key: "data", label: `Data ${dataFiles.length}` },
    { key: "file", label: `Other ${files.length}` },
  ];
  const visibleIDs =
    filter === "image"
      ? images.map((a) => a.id)
      : filter === "document"
        ? documents.map((a) => a.id)
        : filter === "data"
          ? dataFiles.map((a) => a.id)
          : filter === "file"
            ? files.map((a) => a.id)
            : list.map((a) => a.id);
  const selectVisible = () =>
    setSelected((cur) => Array.from(new Set([...cur, ...visibleIDs])));
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ImageIcon className="size-4 text-primary" /> Evidence attachments ({list.length})
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" disabled={scanning || autoBinding} onClick={() => void autoBind()}>
                {autoBinding ? "Assigning…" : "Auto-assign"}
              </Button>
              <Button size="sm" variant="ghost" disabled={scanning} onClick={() => void scan()}>
                {scanning ? "Scanning…" : "Scan and register"}
              </Button>
              {list.length > 0 && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setExpanded((v) => !v)}>
                    {expanded ? "Collapse" : "Expand"}
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href={api.artifactsExportUrl(taskId)}>Download evidence bundle</a>
                  </Button>
                </>
              )}
            </div>
          </CardTitle>
          <CardDescription>
            Screenshots and data samples are collected during task execution and displayed without alteration. Select “View data” to read JSON, CSV, logs, and other data evidence online. Select items to assign them to findings; assigned items appear only in the finding details and its individual report.
          </CardDescription>
        </CardHeader>
        {expanded && (
          <CardContent className="flex flex-col gap-4">
            {list.length === 0 && (
              <p className="text-muted-foreground text-sm">
                No evidence attachments yet. Select “Scan and register” above to add images captured by earlier tasks to the evidence library. Workers automatically register evidence while collecting it in new tasks.
              </p>
            )}
            {selected.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                <span className="font-medium">{selected.length} item(s) selected</span>
                <NativeSelect
                  size="sm"
                  value={assignTo}
                  onChange={(e) => setAssignTo(e.target.value)}
                  className="max-w-[22rem]"
                >
                  <NativeSelectOption value="0">Task-level (not assigned to a finding)</NativeSelectOption>
                  {findingOptions.map((f) => (
                    <NativeSelectOption key={f.id} value={f.id}>
                      {f.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button size="sm" disabled={assigning} onClick={() => void applyAssignment()}>
                  {assigning ? "Saving…" : "Apply assignment"}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={deleting}
                  onClick={() => setConfirmDeleteOpen(true)}
                >
                  <Trash2Icon className="size-3.5" />
                  Delete selected
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
                  Clear
                </Button>
              </div>
            )}
            {list.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {filterChips.map((c) => (
                  <Button
                    key={c.key}
                    size="sm"
                    variant={filter === c.key ? "default" : "outline"}
                    onClick={() => setFilter(c.key)}
                  >
                    {c.label}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" onClick={selectVisible}>
                  Select all visible
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
                  Clear
                </Button>
              </div>
            )}
            {(filter === "all" || filter === "image") && images.length > 0 && (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                {images.map((a) => (
                  <div key={a.id} className="relative">
                    <button
                      type="button"
                      onClick={() => setPreview(a)}
                      className="group relative aspect-square w-full overflow-hidden rounded-md border bg-muted/40 text-left"
                      title={a.note || a.name}
                    >
                      {broken[a.id] ? (
                        <span className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center text-[11px] text-muted-foreground">
                          <ImageOffIcon className="size-5" />
                          Preview unavailable
                          <span className="line-clamp-2 break-all">{a.name}</span>
                        </span>
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbUrl(a.id)}
                          alt={a.note || a.name}
                          loading="lazy"
                          onError={() => setBroken((b) => ({ ...b, [a.id]: true }))}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                      )}
                      <span className="pointer-events-none absolute inset-x-0 bottom-0 line-clamp-1 bg-black/55 px-1.5 py-0.5 text-[10px] text-white">
                        {a.finding_id ? `#${a.finding_id} · ` : ""}
                        {a.note || a.name}
                      </span>
                    </button>
                    <label className="absolute top-1.5 left-1.5 z-10 flex size-5 cursor-pointer items-center justify-center rounded bg-black/55">
                      <input
                        type="checkbox"
                        aria-label={`Select ${a.name}`}
                        className="size-3.5 accent-primary"
                        checked={selected.includes(a.id)}
                        onChange={() => toggleSelected(a.id)}
                      />
                    </label>
                  </div>
                ))}
              </div>
            )}
            {(filter === "all" || filter === "document") && documents.length > 0 && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {documents.map((a) => {
                  const ready = a.preview_state === "ready" && (a.preview_pages ?? 0) > 0;
                  const stateText =
                    a.preview_state === "pending"
                      ? "Generating preview…"
                      : a.preview_state === "failed"
                        ? "Preview failed"
                        : a.preview_state === "skipped"
                          ? "Preview not generated"
                          : "Click to generate preview";
                  return (
                    <div key={a.id} className="relative">
                      <button
                        type="button"
                        onClick={() => {
                          if (ready) setDocPreview({ artifact: a, page: 1 });
                          else void regeneratePreview(a);
                        }}
                        className="group relative flex aspect-[3/4] w-full flex-col overflow-hidden rounded-md border bg-muted/40 text-left"
                        title={a.preview_error || a.note || a.name}
                      >
                        {ready ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={previewUrl(a.id, 1)}
                            alt={a.note || a.name}
                            loading="lazy"
                            className="h-full w-full object-cover object-top transition-transform duration-200 group-hover:scale-105"
                          />
                        ) : (
                          <span className="flex h-full w-full flex-col items-center justify-center gap-1 p-3 text-center text-[11px] text-muted-foreground">
                            <BugIcon className="size-5" />
                            {stateText}
                            {a.preview_error ? <span className="line-clamp-2 break-all">{a.preview_error}</span> : null}
                          </span>
                        )}
                        <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
                          {docLabel(a)}
                          {ready ? ` · ${a.preview_pages} page(s)` : ""}
                          {a.finding_id ? ` · #${a.finding_id}` : ""}
                          {" · "}
                          {a.name}
                        </span>
                      </button>
                      <label className="absolute top-1.5 left-1.5 z-10 flex size-5 cursor-pointer items-center justify-center rounded bg-black/55">
                        <input
                          type="checkbox"
                          aria-label={`Select ${a.name}`}
                          className="size-3.5 accent-primary"
                          checked={selected.includes(a.id)}
                          onChange={() => toggleSelected(a.id)}
                        />
                      </label>
                      {!ready && a.preview_state !== "pending" && (
                        <Button
                          size="sm"
                          variant="secondary"
                          className="absolute right-1.5 bottom-7 z-10 h-6 px-2 text-[11px]"
                          onClick={() => void regeneratePreview(a)}
                        >
                          {a.preview_state === "failed" ? "Retry" : "Generate preview"}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {(filter === "all" || filter === "data") && dataFiles.length > 0 && (
              <div className="flex flex-col divide-y rounded border">
                {dataFiles.map((a) => (
                  <div key={a.id} className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      aria-label={`Select ${a.name}`}
                      className="size-3.5 shrink-0 accent-primary"
                      checked={selected.includes(a.id)}
                      onChange={() => toggleSelected(a.id)}
                    />
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">Data</span>
                    <span className="min-w-0 flex-1 truncate" title={a.note || a.name}>{a.name}</span>
                    {a.finding_id ? (
                      <span className="shrink-0 text-muted-foreground text-xs">#{a.finding_id}</span>
                    ) : null}
                    <span className="shrink-0 text-muted-foreground text-xs">{fmtSize(a.size_bytes)}</span>
                    <Button size="sm" variant="outline" onClick={() => setDataPreview(a)}>
                      View data
                    </Button>
                    <Button size="sm" variant="ghost" asChild>
                      <a href={downloadUrl(a.id)}>Download</a>
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {(filter === "all" || filter === "file") && files.length > 0 && (
              <div className="flex flex-col divide-y rounded border">
                {files.map((a) => (
                  <div key={a.id} className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      aria-label={`Select ${a.name}`}
                      className="size-3.5 shrink-0 accent-primary"
                      checked={selected.includes(a.id)}
                      onChange={() => toggleSelected(a.id)}
                    />
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">{a.kind}</span>
                    <span className="min-w-0 flex-1 truncate">{a.name}</span>
                    {a.finding_id ? (
                      <span className="shrink-0 text-muted-foreground text-xs">#{a.finding_id}</span>
                    ) : null}
                    <span className="shrink-0 text-muted-foreground text-xs">{fmtSize(a.size_bytes)}</span>
                    <Button size="sm" variant="ghost" asChild>
                      <a href={downloadUrl(a.id)}>Download</a>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        )}
      </Card>
      {/* v0.4.53：图片预览接入 ZoomableImageDialog（滚轮缩放/拖拽平移），替代静态 img——
          此前 v0.4.48 只替换了漏洞详情页，任务总览漏掉，大图（2250x1500 曲线图等）看不清细节。 */}
      <ZoomableImageDialog
        open={!!preview}
        onClose={() => setPreview(null)}
        src={preview ? fullUrl(preview.id) : ""}
        title={preview?.note || preview?.name || ""}
        description={
          preview
            ? `${preview.name} · ${fmtSize(preview.size_bytes)}${preview.finding_id ? ` · Finding #${preview.finding_id}` : ""}`
            : ""
        }
        downloadUrl={preview ? downloadUrl(preview.id) : ""}
      />
      <ArtifactDataViewerDialog
        taskId={taskId}
        artifact={dataPreview}
        open={!!dataPreview}
        onClose={() => setDataPreview(null)}
      />
      {/* v0.4.53：文档分页预览同样接入缩放组件——Word/PDF 转图后每页是一张静态图，
          报告细节（表格/签名/小字）不缩放看不清。翻页时 src 变化自动重置缩放。 */}
      <ZoomableImageDialog
        open={!!docPreview}
        onClose={() => setDocPreview(null)}
        src={docPreview ? previewUrl(docPreview.artifact.id, docPreview.page) : ""}
        title={docPreview?.artifact.note || docPreview?.artifact.name || ""}
        description={
          docPreview
            ? `${docPreview.artifact.name} · Page ${docPreview.page} of ${docPreview.artifact.preview_pages ?? 0}${docPreview.artifact.finding_id ? ` · Finding #${docPreview.artifact.finding_id}` : ""}`
            : ""
        }
        downloadUrl={docPreview ? downloadUrl(docPreview.artifact.id) : ""}
        footer={
          docPreview ? (
            <div className="flex items-center justify-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={docPreview.page <= 1}
                onClick={() => setDocPreview((cur) => (cur ? { ...cur, page: cur.page - 1 } : cur))}
              >
                <ChevronLeftIcon className="size-3.5" /> Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={docPreview.page >= (docPreview.artifact.preview_pages ?? 1)}
                onClick={() => setDocPreview((cur) => (cur ? { ...cur, page: cur.page + 1 } : cur))}
              >
                Next <ChevronRightIcon className="size-3.5" />
              </Button>
            </div>
          ) : null
        }
      />

      {/* #50：删除附件二次确认——证据是报告的一部分，误删不可恢复 */}
      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {selected.length} evidence attachment(s)?</AlertDialogTitle>
            <AlertDialogDescription>
              The records and files on disk will be permanently deleted, and references to them in reports will be invalidated. If you only need to free storage, prioritize large samples that are past their validation period.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void deleteSelected();
              }}
            >
              {deleting ? "Deleting…" : "Confirm delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
