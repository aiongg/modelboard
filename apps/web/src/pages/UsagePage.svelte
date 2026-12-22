<script lang="ts">
  import type { HistoryUsageCost, MachineId } from '@modelboard/shared';
  import { onMount } from 'svelte';
  import UsageScreen from '../components/organisms/UsageScreen.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import type {
    UsageBarView,
    UsageChartView,
    UsageRowView,
    UsageSectionView,
    UsageTileView,
  } from '../components/types.ts';
  import {
    currentAccountMark,
    currentAccountName,
    machineCurrentAccounts,
    markedAccountName,
    type CurrentMark,
  } from '../lib/core/currentAccount.ts';
  import { formatHistoryDate } from '../lib/core/history.ts';
  import { formatTokens } from '../lib/core/usage.ts';
  import {
    cacheHitRate,
    chartSpan,
    formatDollars,
    shortModel,
    usageChart,
    usageHourChart,
    usageHoursShown,
    usageSpan,
    type UsageInput,
    type UsageMeasure,
    type UsageStack,
  } from '../lib/core/usageReport.ts';
  import { historyReaderPath } from '../lib/routing/routes.ts';
  import {
    getHistoryStore,
    getMachinesStore,
    getSettingsStore,
    getRouter,
    getUsageStore,
  } from '../lib/state/context.ts';
  import { machineName } from './historyViews.ts';

  interface Props {
    onClose: () => void;
  }

  let { onClose }: Props = $props();

  const usage = getUsageStore();
  const history = getHistoryStore();
  const machines = getMachinesStore();
  const settingsStore = getSettingsStore();
  const hubSettings = $derived(settingsStore.settings);
  const router = getRouter();

  onMount(() => {
    usage.load();
    void history.loadFacets();
  });

  let measure = $state<UsageMeasure>('cost');
  let stack = $state<UsageStack>('kind');
  let hourStack = $state<UsageStack>('kind');

  // Nothing to show until some machine answers; the last answers stay while new ones load.
  const report = $derived(usage.answered > 0 || usage.loading ? usage.shown : null);
  const several = $derived(usage.answered > 1);
  const nameOf = (machine: MachineId | null) => machineName(machines, machine);

  // The accounts new chats use now: this computer's, and each held machine's automatic one.
  const currents = $derived.by((): CurrentMark[] => {
    const here = currentAccountName(hubSettings, settingsStore.accounts);
    const marks: CurrentMark[] = [];
    if (here !== null) {
      marks.push({
        title: settingsStore.accountTitle(null, here),
        mark: currentAccountMark(hubSettings),
        where: several ? nameOf(null) : null,
      });
    }
    for (const { machine, ref } of machineCurrentAccounts(hubSettings, machines.held)) {
      marks.push({
        title: settingsStore.accountTitle(machine, ref),
        mark: currentAccountMark({ autoAccount: true }),
        where: several ? nameOf(machine) : null,
      });
    }
    return marks;
  });

  const value = (u: HistoryUsageCost): number => (measure === 'cost' ? u.cost : u.tokens);
  const format = (n: number): string => (measure === 'cost' ? formatDollars(n) : formatTokens(n));
  const percent = (r: number | null): string =>
    r === null ? '—' : `${String(Math.round(r * 100))}%`;

  const tiles = $derived<UsageTileView[] | null>(
    report === null
      ? null
      : [
          {
            label: 'API-equiv.',
            value: formatDollars(report.totals.cost),
            detail:
              report.totals.unpricedTokens > 0
                ? `${formatTokens(report.totals.unpricedTokens)} tokens of unpriced models left out`
                : 'list prices, not a bill',
          },
          {
            label: 'Tokens',
            value: formatTokens(report.totals.tokens),
            detail: `${formatTokens(report.totals.output)} output`,
          },
          {
            label: 'Cache hits',
            value: percent(cacheHitRate(report.totals)),
            detail: 'reads of all input',
          },
          {
            label: 'Subagent share',
            value: percent(
              report.totals.tokens > 0 ? report.subagents.tokens / report.totals.tokens : null,
            ),
            detail: `${formatTokens(report.subagents.tokens)} tokens`,
          },
        ],
  );

  const dayLabel = (day: string): string =>
    new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

  /** A bar in words: its total, then its parts when there are several. */
  const readout = (
    label: string,
    series: readonly string[],
    parts: readonly number[],
    total: number,
    say: (n: number) => string,
  ): string => {
    const named = parts
      .map((v, i) => (v > 0 ? `${series[i] ?? ''} ${say(v)}` : null))
      .filter((p) => p !== null);
    return `${label}: ${say(total)}${named.length > 1 ? ` · ${named.join(' · ')}` : ''}`;
  };

  const chart = $derived.by((): UsageChartView | null => {
    if (report === null) return null;
    const span = chartSpan(usageSpan(usage.input, usage.today), report.days, usage.today);
    const c = usageChart(report.days, span.from, span.to, measure, stack);
    const bars = c.bars.map((b): UsageBarView => {
      const label = b.day === b.last ? dayLabel(b.day) : `${dayLabel(b.day)} – ${dayLabel(b.last)}`;
      return {
        key: b.day,
        label,
        parts: b.parts,
        total: b.total,
        readout: readout(label, c.series, b.parts, b.total, format),
      };
    });
    const unit = c.weekly ? 'week' : 'day';
    const title = `${measure === 'cost' ? 'API-equiv.' : 'Tokens'} per ${unit}`;
    return {
      series: c.series,
      bars,
      max: format(Math.max(0, ...c.bars.map((b) => b.total))),
      title,
      label: `${title} by ${stack === 'kind' ? 'token kind' : 'model'}, ${String(bars.length)} ${unit}s`,
    };
  });

  const hourLabel = (at: number): string =>
    new Date(at).toLocaleString(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  const clock = (at: number): string =>
    new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  const hourChart = $derived.by((): UsageChartView | null => {
    // No machine sent hours: there is nothing to draw.
    if (report === null || report.hours.length === 0) return null;
    const shown = usageHoursShown(usageSpan(usage.input, usage.today), new Date());
    if (shown.length === 0) return null;
    const c = usageHourChart(report.hours, shown, hourStack, report.days, measure);
    const bars = c.bars.map((b): UsageBarView => {
      const label = hourLabel(b.start);
      const span = `${label}–${clock(b.start + 3_600_000)}`;
      return {
        key: String(b.start),
        label,
        parts: b.parts,
        total: b.total,
        readout: readout(span, c.series, b.parts, b.total, formatTokens),
      };
    });
    const title = 'Tokens per hour';
    return {
      series: c.series,
      bars,
      max: formatTokens(Math.max(0, ...c.bars.map((b) => b.total))),
      title,
      label: `${title} by ${hourStack === 'kind' ? 'token kind' : 'model'}, ${String(bars.length)} hours from ${bars[0]?.label ?? ''}`,
    };
  });

  /** Rows with each one's share of the largest by the measure shown. */
  const rows = (
    list: readonly {
      key: string;
      name: string;
      detail?: string | null;
      usage: HistoryUsageCost;
      onOpen?: () => void;
    }[],
  ): UsageRowView[] => {
    const top = Math.max(0, ...list.map((r) => value(r.usage)));
    return list.map((r) => ({
      key: r.key,
      name: r.name,
      detail: r.detail ?? null,
      tokens: formatTokens(r.usage.tokens),
      cost: formatDollars(r.usage.cost),
      share: top > 0 ? value(r.usage) / top : 0,
      onOpen: r.onOpen,
    }));
  };

  const sections = $derived.by((): UsageSectionView[] => {
    if (report === null) return [];
    const out: UsageSectionView[] = [];
    if (several) {
      out.push({
        key: 'machines',
        title: 'By machine',
        column: 'machine',
        summary: null,
        rows: rows(
          report.machines.map((m) => ({
            key: m.machine ?? '',
            name: nameOf(m.machine),
            usage: m.usage,
          })),
        ),
      });
    }
    out.push({
      key: 'models',
      title: 'By model',
      column: 'model',
      summary: String(report.models.length),
      rows: rows(
        report.models.map((m) => ({ key: m.model, name: shortModel(m.model), usage: m.usage })),
      ),
    });
    out.push({
      key: 'agents',
      title: 'Subagents',
      column: 'agent type',
      summary: `${formatTokens(report.subagents.tokens)} · ${formatDollars(report.subagents.cost)}`,
      rows: rows(
        report.agentTypes.map((t) => ({
          key: t.type,
          name: t.type,
          detail: t.models
            .map((m) => `${shortModel(m.model)} ${formatTokens(m.usage.tokens)}`)
            .join(' · '),
          usage: t.usage,
        })),
      ),
    });
    if (report.accounts.length > 1) {
      out.push({
        key: 'accounts',
        title: 'By account',
        column: 'account',
        summary: null,
        rows: rows(
          report.accounts.map((a) => ({
            key: a.name,
            name: markedAccountName(a.name, currents),
            usage: a.usage,
          })),
        ),
      });
    }
    out.push({
      key: 'projects',
      title: 'By project',
      column: 'project',
      summary: String(report.projects.length),
      rows: rows(
        report.projects.map((p) => ({
          key: p.project?.key ?? '',
          name: p.project?.name ?? 'unknown',
          usage: p.usage,
        })),
      ),
    });
    out.push({
      key: 'conversations',
      title: 'Costliest conversations',
      column: 'conversation',
      summary: null,
      rows: rows(
        report.conversations.map((c) => ({
          key: c.key,
          name: c.title === '' ? c.id.slice(0, 8) : c.title,
          detail: [
            c.project?.name,
            formatHistoryDate(c.end ?? c.start),
            `${String(c.turns)} turn${c.turns === 1 ? '' : 's'}`,
            several ? nameOf(c.machine) : null,
          ]
            .filter((f) => f !== null && f !== undefined && f !== '')
            .join(' · '),
          usage: c.usage,
          onOpen: () => {
            router.navigate(historyReaderPath(c.machine, c.id));
          },
        })),
      ),
    });
    return out;
  });

  const notes = $derived(
    usage.answers.flatMap((a) =>
      a.kind === 'failed'
        ? [
            {
              key: `${a.machine ?? ''}:${a.message}`,
              text: usage.answers.length > 1 ? `${nameOf(a.machine)}: ${a.message}` : a.message,
            },
          ]
        : [],
    ),
  );

  const footnote = $derived(
    report?.pricesAsOf
      ? `API-equiv. is what these tokens would cost at API list prices as of ${report.pricesAsOf}. Subscription accounts are not billed this way. Cache hits are cache reads over all input read. Models without a listed price count as tokens only.`
      : null,
  );
</script>

<ItemFullscreen>
  <UsageScreen
    input={usage.input}
    onInput={(patch: Partial<UsageInput>) => {
      usage.set(patch);
    }}
    projects={history.projects.map((p) => ({ value: p.key, label: p.name }))}
    accounts={history.accounts.map((a) => ({ value: a, label: settingsStore.accountTitleAny(a) }))}
    {measure}
    onMeasure={(m: UsageMeasure) => {
      measure = m;
    }}
    {stack}
    onStack={(s: UsageStack) => {
      stack = s;
    }}
    {tiles}
    {chart}
    {hourChart}
    {hourStack}
    onHourStack={(s: UsageStack) => {
      hourStack = s;
    }}
    {sections}
    {notes}
    loading={usage.loading}
    {footnote}
    onRefresh={() => {
      usage.load();
    }}
    {onClose}
  />
</ItemFullscreen>
