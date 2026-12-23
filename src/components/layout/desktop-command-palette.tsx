"use client";

import { use, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Command as CommandPrimitive } from "cmdk";
import { useTranslations } from "next-intl";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  ChartCandlestick,
  ChevronRight,
  Clock3,
  CornerDownLeft,
  History,
  Landmark,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Target,
  TrendingUp,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { signOut } from "next-auth/react";
import { signOutAfterDeletes } from "@/lib/undo-delete";
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { CLIENT_STORAGE_KEYS, writeClientStorage } from "@/lib/client-storage";
import {
  parseCommandQuery,
  portfolioDestinations,
  searchPalette,
  type Destination,
  rankMatches,
  type PortfolioIndex,
  type SearchItem,
} from "@/lib/command-search";
import { useIsMobile } from "@/hooks/use-is-mobile";
import type { CommandPreviews } from "@/lib/services/command-preview-service";
import { CommandPortfolioPreview } from "./command-portfolio-preview";
import { accountActions, eligibleAccounts } from "@/components/dashboard/quick-actions";
import type { PaletteData } from "./lazy-command-palette";
import { usePrivacyMode } from "./privacy-mode-context";

type View = "search" | "shortcuts";

type AccountAction = (typeof accountActions)[number]["action"] | "transactions";

interface DesktopCommandPaletteDialogProps extends PaletteData {
  view: View;
  onViewChange: (view: View | null) => void;
  onNavigate: (href: string) => void;
  onTogglePrivacy: () => void;
  onToggleSidebar: () => void;
  onRefreshPrices: () => void;
}

type Entry = SearchItem & {
  kind?: Destination["kind"];
  category?: string;
  icon: LucideIcon;
  shortcut?: string;
} & ({ action: AccountAction } | { action?: never; run: () => void });

const recentLimit = 3;
const scopeLabels = {
  actions: "commandPalette.actions",
  account: "nav.accounts",
  holding: "commandPalette.holdings",
  goal: "nav.goals",
} as const;

function readRecent(userId: string): string[] {
  try {
    const ids: unknown = JSON.parse(
      localStorage.getItem(CLIENT_STORAGE_KEYS.recentCommands(userId).current) ?? "[]",
    );
    if (Array.isArray(ids)) {
      return [...new Set(ids.filter((id): id is string => typeof id === "string"))].slice(
        0,
        recentLimit,
      );
    }
  } catch {
    // Storage can be unavailable or contain invalid JSON.
  }
  return [];
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return text;
  const start = text.toLowerCase().indexOf(query.toLowerCase());
  if (start === -1) return text;
  const end = start + query.length;
  return (
    <>
      {text.slice(0, start)}
      <mark className="bg-transparent font-semibold text-foreground">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

function usePaletteData<T>(path: string, enabled: boolean) {
  const [items, setItems] = useState<T | null>();
  useEffect(() => {
    if (!enabled || items !== undefined) return;
    const controller = new AbortController();
    async function load() {
      try {
        // Both routes return private, no-store. A request-side no-store would
        // also force Next dev to bypass the user-scoped server caches.
        const response = await fetch(path, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const { data }: { data: T } = await response.json();
        if (!controller.signal.aborted) setItems(data ?? null);
      } catch {
        if (!controller.signal.aborted) setItems(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [enabled, items, path]);
  return { data: items, retry: () => setItems(undefined) };
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-border/70 bg-muted/40 px-1 font-sans text-xs leading-none">
      {children}
    </kbd>
  );
}

// Buttons inside cmdk must handle activation without also selecting the active option.
function stopCommandSelection(event: React.KeyboardEvent) {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation();
}

function PaletteRow({
  item,
  query,
  onSelect,
  onRemove,
}: {
  item: Entry;
  query: string;
  onSelect: (item: Entry) => void;
  onRemove?: (id: string) => void;
}) {
  const t = useTranslations();
  const Icon = onRemove ? Clock3 : item.icon;
  return (
    <div className="group/row relative">
      <CommandItem
        value={item.id}
        onSelect={() => onSelect(item)}
        className={`min-h-10 gap-3 [&>svg:last-child]:hidden ${onRemove ? "pr-10" : ""}`}
      >
        <Icon aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
        {item.symbol && (
          <span className="max-w-1/3 shrink-0 truncate font-mono" title={item.symbol}>
            <Highlight text={item.symbol} query={query} />
          </span>
        )}
        <span
          className={item.symbol ? "truncate text-muted-foreground" : "truncate"}
          title={item.label}
        >
          <Highlight text={item.label} query={query} />
        </span>
        {item.detail && (
          <span
            className={
              !item.category
                ? "ml-auto text-xs text-muted-foreground"
                : "text-xs text-muted-foreground"
            }
          >
            <Highlight text={item.detail} query={query} />
          </span>
        )}
        {(item.category || item.context) && (
          <span
            className="ml-auto max-w-[45%] shrink-0 truncate text-xs text-muted-foreground"
            title={item.context}
          >
            {[item.category, item.context].filter(Boolean).join(" · ")}
          </span>
        )}
        {item.action && (
          <ChevronRight aria-hidden className="ml-auto size-3.5 text-muted-foreground" />
        )}
        {item.shortcut && (
          <CommandShortcut className="tracking-normal">
            <Key>{item.shortcut}</Key>
          </CommandShortcut>
        )}
      </CommandItem>
      {onRemove && (
        <button
          type="button"
          aria-label={t("commandPalette.removeRecent", {
            name: item.symbol && item.context ? item.symbol + " · " + item.context : item.label,
          })}
          className="absolute right-1 top-1 grid size-8 place-items-center rounded-md text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/row:opacity-100"
          onKeyDown={stopCommandSelection}
          onClick={() => onRemove(item.id)}
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </div>
  );
}

export function DesktopCommandPaletteDialog({
  view,
  userId,
  accounts,
  onViewChange,
  onNavigate,
  onTogglePrivacy,
  onToggleSidebar,
  onRefreshPrices,
}: DesktopCommandPaletteDialogProps) {
  const t = useTranslations();
  const pathname = usePathname();
  const { privacyMode } = usePrivacyMode();
  const quickAccounts = use(accounts);
  const [recentIds, setRecentIds] = useState(() => readRecent(userId));
  const [picker, setPicker] = useState<{ action: AccountAction; previousQuery: string } | null>(
    null,
  );
  const picking = privacyMode ? undefined : picker?.action;
  const input = useRef<HTMLInputElement>(null);
  const [isMac] = useState(() => navigator.userAgent.includes("Mac"));
  const modifier = isMac ? "⌘" : "Ctrl+";
  const help = view === "shortcuts";
  const [inputValue, setInputValue] = useState("");
  const [selected, setSelected] = useState("");
  const query = inputValue.trim();
  const scopeId = useId();
  const { scope, prefix, value, term } = parseCommandQuery(picking ? "" : inputValue);
  const scopeLabel = scope && t(scopeLabels[scope]);
  const narrow = useIsMobile(1280);
  const [keepWide, setKeepWide] = useState(false);
  const searchEnabled = !privacyMode && !help && !picking && !!query && scope !== "actions";
  const { data: index, retry: retrySearch } = usePaletteData<PortfolioIndex>(
    "/api/command-search",
    searchEnabled,
  );
  const portfolio = useMemo(() => index && portfolioDestinations(index), [index]);
  useEffect(() => {
    if (!help) input.current?.focus();
  }, [help, picking]);

  const commands = useMemo(() => {
    const pages = [
      { href: "/", label: t("nav.dashboard"), icon: LayoutDashboard },
      { href: "/accounts", label: t("nav.accounts"), icon: Wallet },
      { href: "/goals", label: t("nav.goals"), icon: Target },
      { href: "/stocks", label: t("nav.stocks"), icon: ChartCandlestick },
      { href: "/analysis", label: t("nav.analysis"), icon: BarChart3 },
      { href: "/projections", label: t("nav.projections"), icon: TrendingUp },
      { href: "/history", label: t("nav.history"), icon: History },
      { href: "/settings", label: t("nav.settings"), icon: Settings },
      { href: "/changelog", label: t("nav.changelog"), icon: Sparkles },
    ];
    const navigation: Entry[] = pages.map(({ href, label, icon }, index) => ({
      id: href,
      label,
      icon,
      shortcut: index < 8 ? String(index + 1) : undefined,
      run: () => onNavigate(href),
    }));
    const actions: Entry[] = [
      {
        id: "holding",
        label: t("quickActions.holding"),
        icon: Plus,
        shortcut: pathname === "/accounts" ? "I" : undefined,
        run: () => onNavigate("/accounts?quick=holding"),
      },
      {
        id: "account",
        label: t("quickActions.account"),
        icon: Landmark,
        shortcut: pathname === "/accounts" ? "N" : undefined,
        run: () => onNavigate("/accounts?quick=account"),
      },
    ];
    if (!privacyMode) {
      for (const { action, Icon } of accountActions) {
        if (!eligibleAccounts(quickAccounts, action).length) continue;
        actions.push({
          id: action,
          action,
          label: t(`quickActions.${action}`),
          icon: Icon,
        });
      }
    }
    if (pathname === "/") {
      actions.push({
        id: "refresh",
        label: t("commandPalette.refreshPrices"),
        icon: RefreshCw,
        shortcut: modifier + "'",
        run: onRefreshPrices,
      });
    }

    const utilities: Entry[] = [
      {
        id: "privacy",
        label: t("commandPalette.togglePrivacy"),
        icon: Shield,
        shortcut: modifier + ";",
        run: onTogglePrivacy,
      },
      {
        id: "sidebar",
        label: t("commandPalette.toggleSidebar"),
        icon: PanelLeftClose,
        shortcut: modifier + "\\",
        run: onToggleSidebar,
      },
    ];
    if (!privacyMode && quickAccounts.length) {
      utilities.push({
        id: "transactions",
        action: "transactions",
        label: t("quickActions.transactions"),
        icon: ReceiptText,
      });
    }
    const signOutEntry: Entry = {
      id: "logout",
      label: t("commandPalette.signOut"),
      icon: LogOut,
      run: () => void signOutAfterDeletes(() => signOut({ callbackUrl: "/login" })),
    };
    const kinds = {
      account: { icon: Wallet, category: t("commandPalette.account") },
      holding: { icon: TrendingUp, category: t("commandPalette.holding") },
      stock: { icon: ChartCandlestick, category: t("nav.stocks") },
      goal: { icon: Target, category: t("commandPalette.goal") },
    };
    function toEntry(item: Destination | Entry): Entry {
      return "href" in item
        ? {
            ...item,
            ...kinds[item.kind],
            ...(scope ? { category: undefined } : {}),
            run: () => onNavigate(item.href),
          }
        : item;
    }
    const pagesOnHome = navigation.filter((page) => page.id !== "/changelog");
    const homeEntries = [...actions, ...pagesOnHome];
    return { actions, utilities, navigation, signOutEntry, toEntry, pagesOnHome, homeEntries };
  }, [
    modifier,
    onNavigate,
    onRefreshPrices,
    onTogglePrivacy,
    onToggleSidebar,
    pathname,
    privacyMode,
    quickAccounts,
    scope,
    t,
  ]);

  const saveRecent = useCallback(
    (ids: string[]) => {
      const next = ids.slice(0, recentLimit);
      setRecentIds(next);
      writeClientStorage(
        localStorage,
        CLIENT_STORAGE_KEYS.recentCommands(userId),
        JSON.stringify(next),
      );
    },
    [userId],
  );

  const removeRecent = useCallback(
    (id?: string) => {
      saveRecent(id ? recentIds.filter((value) => value !== id) : []);
      input.current?.focus();
    },
    [recentIds, saveRecent],
  );

  function back() {
    if (!picker) return;
    setInputValue(picker.previousQuery);
    setSelected(picker.action);
    setPicker(null);
  }

  // Selection and preview updates must not rescore or rebuild the result list.
  const { groups, visible, recent, results, hasPreview } = useMemo(() => {
    const { actions, utilities, navigation, signOutEntry, toEntry, pagesOnHome, homeEntries } =
      commands;
    // Resolve stored IDs against the signed-in user's current portfolio. Never persist labels.
    const recentAssets =
      !query && !picking && !privacyMode && recentIds.some((id) => /^(account|holding)-/.test(id))
        ? portfolioDestinations({ accounts: quickAccounts, goals: [], stocks: [] })
            .filter((item) => recentIds.includes(item.id))
            .map(toEntry)
        : [];
    const recent =
      privacyMode || query || picking
        ? []
        : recentIds.flatMap((id) =>
            [...homeEntries, ...recentAssets].filter((entry) => entry.id === id),
          );

    const destinations = !privacyMode && portfolio ? portfolio : [];
    const choices: Entry[] = picking
      ? (picking === "transactions" ? quickAccounts : eligibleAccounts(quickAccounts, picking)).map(
          (account) => ({
            id: "account-" + account.id,
            label: account.name,
            detail: account.currency,
            icon: Wallet,
            run: () => {
              const id = encodeURIComponent(account.id);
              const target =
                picking === "transactions" ? "?focus=transactions-" + id : "?quick=" + picking;
              onNavigate("/accounts/" + id + target);
            },
          }),
        )
      : [];
    const results = picking
      ? query
        ? rankMatches(choices, query)
        : choices
      : query
        ? searchPalette(
            query,
            destinations,
            [...actions, ...utilities, signOutEntry],
            navigation,
          ).map(toEntry)
        : [];
    const groups: { label: string; items: Entry[]; isRecent?: boolean }[] =
      picking || query
        ? [
            {
              label: picking
                ? t("quickActions.choose")
                : (scopeLabel ?? t("commandPalette.results")),
              items: results,
            },
          ]
        : [
            { label: t("commandPalette.recent"), isRecent: true, items: recent },
            {
              label: t("quickActions.actions"),
              items: actions.filter((item) => !recent.includes(item)),
            },
            {
              label: t("commandPalette.groupNavigation"),
              items: pagesOnHome.filter((item) => !recent.includes(item)),
            },
          ];
    const visible = groups.flatMap((group) => group.items);

    const hasPreview = results.some((item) => item.kind !== undefined);
    return { groups, visible, recent, results, hasPreview };
  }, [
    commands,
    onNavigate,
    picking,
    portfolio,
    privacyMode,
    query,
    quickAccounts,
    recentIds,
    scopeLabel,
    t,
  ]);
  const active = visible.find((item) => item.id === selected) ?? visible[0];
  const activeId = active?.id ?? "";
  const allowPreview = !narrow && !privacyMode && !picking && !help && !!query;
  const canPreview = allowPreview && hasPreview;
  const wide = allowPreview && (keepWide || hasPreview);
  const preview = canPreview && active?.kind ? active : null;
  const { data: previews, retry: retryPreview } = usePaletteData<CommandPreviews>(
    "/api/command-search/preview",
    canPreview,
  );
  function updateQuery(next: string) {
    // Once a preview opens, keep the dialog wide until the whole search is cleared.
    if (!picking) setKeepWide(Boolean(next.trim()) && wide);
    setInputValue(next);
    setSelected("");
  }

  function removeScope() {
    updateQuery(value);
    input.current?.focus();
  }

  function retryButton(retry: () => void) {
    return (
      <button
        type="button"
        className="h-8 shrink-0 rounded-sm px-1 font-medium text-foreground hover:underline focus-visible:underline"
        onKeyDown={stopCommandSelection}
        onClick={() => {
          retry();
          input.current?.focus();
        }}
      >
        {t("errors.retry")}
      </button>
    );
  }
  function searchNotice() {
    if (picking || scope === "actions")
      return results.length ? null : t("commandPalette.noResults");
    if (privacyMode) return results.length ? null : t("commandPalette.privateResults");
    if (portfolio === null) return t("commandPalette.unavailable");
    if (results.length) return null;
    return portfolio === undefined ? t("common.loading") : t("commandPalette.noResults");
  }
  const status = query && searchNotice();

  const rows = useMemo(() => {
    function select(item: Entry) {
      if (item.action) {
        setPicker({ action: item.action, previousQuery: inputValue });
        setInputValue("");
        setSelected("");
        return;
      }
      const id = picking || item.id;
      if (
        !privacyMode &&
        (commands.homeEntries.some((entry) => entry.id === id) || /^(account|holding)-/.test(id))
      ) {
        saveRecent([id, ...recentIds.filter((value) => value !== id)]);
      }
      onViewChange(null);
      item.run();
    }

    return groups.map(
      ({ label, items, isRecent }) =>
        items.length > 0 && (
          <CommandGroup
            key={label}
            value={label}
            heading={scope ? undefined : label}
            className="relative **:[[cmdk-group-heading]]:font-semibold before:mx-2 before:mb-1 before:hidden before:h-px before:bg-border/70 [[cmdk-group]:not([hidden])~&]:before:block"
          >
            {isRecent && (
              <button
                type="button"
                className="absolute top-1 right-3 h-7 px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:underline"
                onKeyDown={stopCommandSelection}
                onClick={() => removeRecent()}
              >
                {t("commandPalette.clearRecent")}
              </button>
            )}
            {items.map((item) => (
              <PaletteRow
                key={item.id}
                item={item}
                query={picking ? query : term}
                onSelect={select}
                onRemove={isRecent ? removeRecent : undefined}
              />
            ))}
          </CommandGroup>
        ),
    );
  }, [
    groups,
    commands,
    inputValue,
    onViewChange,
    picking,
    privacyMode,
    query,
    recentIds,
    removeRecent,
    saveRecent,
    scope,
    t,
    term,
  ]);

  const shortcuts = [
    [t("commandPalette.openPalette"), modifier + "K"],
    [t("nav.keyboardShortcuts"), "?"],
    [t("commandPalette.navigateTabs"), "1–8"],
    [t("commandPalette.goToShortcut"), t("commandPalette.goSequence")],
    [t("commandPalette.createNew"), "N"],
    [t("commandPalette.addItem"), "I"],
    [t("commandPalette.removeSelected"), "Shift + Delete"],
    [t("commandPalette.searchActions"), ">"],
    [t("commandPalette.scopeAccounts"), "@"],
    [t("commandPalette.searchHoldings"), "$"],
    [t("commandPalette.searchGoals"), "#"],
    ...[...commands.actions, ...commands.utilities]
      .filter((item) => item.shortcut && item.shortcut.length > 1)
      .map((item) => [item.label, item.shortcut]),
  ];

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (!open && picking && !help && details.reason === "escape-key") {
          details.cancel();
          back();
        } else if (!open) onViewChange(null);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={`top-[16dvh] flex max-h-[min(68dvh,41rem)] translate-y-0 flex-col gap-0 overflow-hidden p-0 transition-none md:max-w-[35rem] lg:max-w-[38rem] ${wide ? "xl:max-w-[58rem]" : "xl:max-w-[42rem] 2xl:max-w-[45rem]"}`}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (
            !help &&
            !query &&
            !picking &&
            event.shiftKey &&
            event.key === "Delete" &&
            recent.some((item) => item.id === activeId)
          ) {
            event.preventDefault();
            removeRecent(activeId);
          } else if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey) {
            event.preventDefault();
            onViewChange(help ? "search" : "shortcuts");
          } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
            event.preventDefault();
            onViewChange(help ? "search" : null);
          }
        }}
      >
        {help ? (
          <>
            <div className="flex h-13 shrink-0 items-center gap-2 border-b px-3">
              <button
                type="button"
                autoFocus
                aria-label={t("common.back")}
                onClick={() => onViewChange("search")}
                className="grid size-8 place-items-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ArrowLeft className="size-4" aria-hidden />
              </button>
              <DialogTitle className="text-sm">{t("nav.keyboardShortcuts")}</DialogTitle>
            </div>
            <dl
              tabIndex={0}
              className="min-h-0 overflow-y-auto overscroll-contain px-5 py-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {shortcuts.map(([label, key]) => (
                <div key={label} className="flex min-h-10 items-center justify-between gap-4">
                  <dt>{label}</dt>
                  <dd className="shrink-0 text-muted-foreground">
                    <Key>{key}</Key>
                  </dd>
                </div>
              ))}
            </dl>
          </>
        ) : picking ? (
          <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
            <button
              type="button"
              aria-label={t("common.back")}
              onClick={back}
              className="grid size-8 place-items-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </button>
            <DialogTitle className="text-sm">{t(`quickActions.${picking}`)}</DialogTitle>
          </div>
        ) : (
          <DialogTitle className="sr-only">{t("commandPalette.title")}</DialogTitle>
        )}
        {/* Keep cmdk mounted so returning from help preserves the filter and active option. */}
        <Command
          label={t("commandPalette.title")}
          shouldFilter={false}
          value={activeId}
          onValueChange={setSelected}
          className={help ? "hidden" : "h-auto min-h-0 p-0"}
        >
          <div className="flex h-13 shrink-0 items-center gap-3 border-b px-4">
            <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            {scopeLabel && (
              <button
                type="button"
                className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-md border border-border/80 bg-muted/60 px-2 text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:h-6"
                aria-label={t("commandPalette.removeScope", { scope: scopeLabel })}
                onKeyDown={stopCommandSelection}
                onClick={removeScope}
              >
                <span id={scopeId}>{scopeLabel}</span>
                <X aria-hidden className="size-3 text-muted-foreground" />
              </button>
            )}
            <CommandPrimitive.Input
              ref={input}
              aria-describedby={scopeLabel ? scopeId : undefined}
              className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
              value={picking ? inputValue : value}
              onValueChange={(next) => {
                // A new prefix replaces the active filter, including when pasting a full query.
                updateQuery(prefix && !parseCommandQuery(next).scope ? prefix + next : next);
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Backspace" &&
                  scope &&
                  !value &&
                  !event.nativeEvent.isComposing &&
                  !event.repeat
                ) {
                  event.preventDefault();
                  removeScope();
                }
              }}
              placeholder={
                picking
                  ? t("commandPalette.searchAccounts")
                  : scope
                    ? t("commandPalette.filterScope")
                    : privacyMode
                      ? t("commandPalette.placeholder")
                      : t("commandPalette.portfolioPlaceholder")
              }
            />
          </div>
          <div
            className={
              canPreview
                ? "grid min-h-[min(18.75rem,calc(68dvh-6.125rem))] grid-cols-[minmax(0,3fr)_minmax(0,2fr)] grid-rows-[minmax(0,1fr)]"
                : "flex min-h-0 flex-col"
            }
          >
            <CommandList className="max-h-none min-h-0 overscroll-contain p-1 [&_[cmdk-item][aria-selected=true]]:bg-foreground/10">
              {status && (
                <div className="flex items-center justify-between gap-2 px-4 py-4 text-sm text-muted-foreground">
                  <span role="status">{status}</span>
                  {searchEnabled && index === null && retryButton(retrySearch)}
                </div>
              )}
              {rows}
            </CommandList>
            {canPreview &&
              (preview ? (
                <CommandPortfolioPreview
                  item={preview}
                  previews={previews}
                  retry={previews === null && retryButton(retryPreview)}
                />
              ) : (
                <div className="grid place-items-center border-l bg-muted/15 px-6 text-center text-sm text-muted-foreground">
                  {t("commandPalette.previewHint")}
                </div>
              ))}
          </div>
        </Command>
        <div className="flex h-11 shrink-0 items-center gap-4 border-t bg-muted/20 px-4 text-xs text-muted-foreground">
          {!help && (
            <>
              <span className="flex items-center gap-1.5">
                <Key>
                  <ArrowUp className="size-3" />
                  <ArrowDown className="size-3" />
                </Key>
                {t("commandPalette.navigate")}
              </span>
              <span className="flex items-center gap-1.5">
                <Key>
                  <CornerDownLeft className="size-3" />
                </Key>
                {t("commandPalette.select")}
              </span>
            </>
          )}
          <button
            type="button"
            className="flex h-8 items-center gap-1.5 rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => (picking && !help ? back() : onViewChange(null))}
          >
            <Key>Esc</Key>
            {picking && !help ? t("common.back") : t("common.close")}
          </button>
          <button
            type="button"
            className="ml-auto flex h-8 items-center gap-1.5 rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onViewChange(help ? "search" : "shortcuts")}
          >
            <Key>?</Key>
            {help ? t("commandPalette.title") : t("commandPalette.groupShortcuts")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
