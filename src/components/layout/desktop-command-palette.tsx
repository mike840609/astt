"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Command as CommandPrimitive } from "cmdk";
import { useTranslations } from "next-intl";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  ChartCandlestick,
  Clock3,
  CornerDownLeft,
  History,
  Landmark,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Target,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { signOut } from "next-auth/react";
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
  portfolioDestinations,
  rankMatches,
  type PortfolioIndex,
  type SearchItem,
} from "@/lib/command-search";
import { usePrivacyMode } from "./privacy-mode-context";

type View = "search" | "shortcuts";

interface DesktopCommandPaletteDialogProps {
  view: View;
  onViewChange: (view: View | null) => void;
  onNavigate: (href: string) => void;
  onTogglePrivacy: () => void;
  onToggleSidebar: () => void;
  onRefreshPrices: () => void;
}

type Entry = SearchItem & {
  category?: string;
  icon: LucideIcon;
  shortcut?: string;
  run: () => void;
};

const recentKey = CLIENT_STORAGE_KEYS.recentCommands;
const recentLimit = 3;

function readRecent(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(recentKey.current) ?? "[]");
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

function usePortfolioIndex(enabled: boolean) {
  const [items, setItems] = useState<ReturnType<typeof portfolioDestinations> | null>();
  useEffect(() => {
    if (!enabled || items !== undefined) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/command-search", {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const { data }: { data: PortfolioIndex } = await response.json();
        if (!controller.signal.aborted) setItems(portfolioDestinations(data));
      } catch {
        if (!controller.signal.aborted) setItems(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [enabled, items]);
  return items;
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-border/70 bg-muted/40 px-1 font-sans text-xs leading-none">
      {children}
    </kbd>
  );
}

export function DesktopCommandPaletteDialog({
  view,
  onViewChange,
  onNavigate,
  onTogglePrivacy,
  onToggleSidebar,
  onRefreshPrices,
}: DesktopCommandPaletteDialogProps) {
  const t = useTranslations();
  const pathname = usePathname();
  const { privacyMode } = usePrivacyMode();
  const [recentIds] = useState(readRecent);
  const input = useRef<HTMLInputElement>(null);
  const [isMac] = useState(() => navigator.userAgent.includes("Mac"));
  const modifier = isMac ? "⌘" : "Ctrl+";
  const help = view === "shortcuts";
  const [inputValue, setInputValue] = useState("");
  const [selected, setSelected] = useState("");
  const query = inputValue.trim();
  const portfolio = usePortfolioIndex(!privacyMode && !help && query.length > 0);
  useEffect(() => {
    if (!help) input.current?.focus();
  }, [help]);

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
  if (pathname === "/") {
    actions.splice(2, 0, {
      id: "refresh",
      label: t("commandPalette.refreshPrices"),
      icon: RefreshCw,
      shortcut: modifier + "'",
      run: onRefreshPrices,
    });
  }

  // Persist only fixed command IDs. Resolve them against the current locale and available actions.
  const entries = [...actions, ...navigation];
  const recent = privacyMode
    ? []
    : recentIds.flatMap((id) => entries.filter((item) => item.id === id));
  const defaultGroups = [
    { label: t("commandPalette.recent"), items: recent.map((item) => ({ ...item, icon: Clock3 })) },
    { label: t("quickActions.actions"), items: actions.filter((item) => !recent.includes(item)) },
    {
      label: t("commandPalette.groupNavigation"),
      items: navigation.filter((item) => !recent.includes(item)),
    },
  ];

  const signOutEntry: Entry = {
    id: "logout",
    label: t("commandPalette.signOut"),
    icon: LogOut,
    run: () => void signOut({ callbackUrl: "/login" }),
  };
  const kinds = {
    account: { icon: Wallet, category: t("commandPalette.account") },
    holding: { icon: TrendingUp, category: t("commandPalette.holding") },
    stock: { icon: ChartCandlestick, category: t("nav.stocks") },
    goal: { icon: Target, category: t("commandPalette.goal") },
  };
  const destinations = query && !privacyMode && portfolio ? portfolio : [];
  const matches: Entry[] = rankMatches([...destinations, ...entries, signOutEntry], query).map(
    (item) =>
      "href" in item ? { ...item, ...kinds[item.kind], run: () => onNavigate(item.href) } : item,
  );
  const groups = query ? [{ label: t("commandPalette.results"), items: matches }] : defaultGroups;
  const visible = query
    ? matches
    : [...defaultGroups.flatMap((group) => group.items), signOutEntry];
  const activeId = visible.find((item) => item.id === selected)?.id ?? visible[0]?.id ?? "";
  function searchNotice() {
    if (privacyMode) return matches.length ? null : t("commandPalette.privateResults");
    if (portfolio === null) return t("commandPalette.unavailable");
    if (matches.length) return null;
    return portfolio === undefined ? t("common.loading") : t("commandPalette.noResults");
  }
  const status = query && searchNotice();

  function select(item: Entry) {
    if (!privacyMode && item.id !== "privacy" && entries.some((entry) => entry.id === item.id)) {
      const ids = [item.id, ...recent.map((entry) => entry.id).filter((id) => id !== item.id)];
      writeClientStorage(localStorage, recentKey, JSON.stringify(ids.slice(0, recentLimit)));
    }
    onViewChange(null);
    item.run();
  }

  const shortcuts = [
    [t("commandPalette.openPalette"), modifier + "K"],
    [t("nav.keyboardShortcuts"), "?"],
    [t("commandPalette.navigateTabs"), "1–8"],
    [t("commandPalette.goToShortcut"), t("commandPalette.goSequence")],
    [t("commandPalette.createNew"), "N"],
    [t("commandPalette.addItem"), "I"],
    ...actions
      .filter((item) => item.shortcut && item.shortcut.length > 1)
      .map((item) => [item.label, item.shortcut]),
  ];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onViewChange(null);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="top-[16dvh] flex max-h-[min(68dvh,41rem)] translate-y-0 flex-col gap-0 overflow-hidden p-0 transition-none md:max-w-[35rem] lg:max-w-[38rem] xl:max-w-[42rem] 2xl:max-w-[45rem]"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey) {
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
            <CommandPrimitive.Input
              ref={input}
              className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
              value={inputValue}
              onValueChange={(next) => {
                setInputValue(next);
                setSelected("");
              }}
              placeholder={
                privacyMode
                  ? t("commandPalette.placeholder")
                  : t("commandPalette.portfolioPlaceholder")
              }
            />
          </div>
          <CommandList className="max-h-none min-h-0 overscroll-contain p-1 [&_[cmdk-item][aria-selected=true]]:bg-foreground/10">
            {status && (
              <div role="status" className="px-4 py-4 text-sm text-muted-foreground">
                {status}
              </div>
            )}
            {groups.map(
              ({ label, items }) =>
                items.length > 0 && (
                  <CommandGroup
                    key={label}
                    heading={label}
                    className="**:[[cmdk-group-heading]]:font-semibold before:mx-2 before:mb-1 before:hidden before:h-px before:bg-border/70 [[cmdk-group]:not([hidden])~&]:before:block"
                  >
                    {items.map((item) => (
                      <CommandItem
                        key={item.id}
                        value={item.id}
                        onSelect={() => select(item)}
                        className="min-h-10 gap-3 [&>svg:last-child]:hidden"
                      >
                        <item.icon
                          aria-hidden
                          className="size-4 text-muted-foreground"
                          strokeWidth={1.75}
                        />
                        {item.symbol && (
                          <span
                            className="max-w-1/3 shrink-0 truncate font-mono"
                            title={item.symbol}
                          >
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
                          <span className="text-xs text-muted-foreground">
                            <Highlight text={item.detail} query={query} />
                          </span>
                        )}
                        {item.category && (
                          <span
                            className="ml-auto max-w-[45%] shrink-0 truncate text-xs text-muted-foreground"
                            title={item.context}
                          >
                            {item.category}
                            {item.context && ` · ${item.context}`}
                          </span>
                        )}
                        {item.shortcut && (
                          <CommandShortcut className="tracking-normal">
                            <Key>{item.shortcut}</Key>
                          </CommandShortcut>
                        )}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                ),
            )}
            {!query && (
              <CommandItem
                value={signOutEntry.id}
                className="mx-1 min-h-10 gap-3"
                onSelect={() => select(signOutEntry)}
              >
                <LogOut className="size-4 text-muted-foreground" aria-hidden />
                {signOutEntry.label}
              </CommandItem>
            )}
          </CommandList>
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
            onClick={() => onViewChange(null)}
          >
            <Key>Esc</Key>
            {t("common.close")}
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
