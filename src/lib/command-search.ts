type NamedItem = { id: string; name: string };
type Security = NamedItem & { symbol: string };
export type PortfolioIndex = {
  accounts: (NamedItem & { currency: string; holdings: Security[] })[];
  stocks: Security[];
  goals: NamedItem[];
};

export type SearchItem = {
  id: string;
  label: string;
  symbol?: string;
  detail?: string;
  context?: string;
};

export type Destination = SearchItem & {
  kind: "account" | "holding" | "stock" | "goal";
  href: string;
};

export function portfolioDestinations(data: PortfolioIndex): Destination[] {
  const items: Destination[] = [];
  for (const account of data.accounts) {
    const href = "/accounts/" + encodeURIComponent(account.id);
    items.push({
      kind: "account",
      id: "account-" + account.id,
      label: account.name,
      detail: account.currency,
      href,
    });
    for (const holding of account.holdings) {
      const id = "holding-" + holding.id;
      items.push({
        kind: "holding",
        id,
        label: holding.name,
        symbol: holding.symbol,
        context: account.name,
        href: href + "?focus=" + encodeURIComponent(id),
      });
    }
  }
  for (const stock of data.stocks) {
    const id = "stock-" + stock.id;
    items.push({
      kind: "stock",
      id,
      label: stock.name,
      symbol: stock.symbol,
      href: "/stocks?focus=" + encodeURIComponent(id),
    });
  }
  for (const goal of data.goals) {
    const id = "goal-" + goal.id;
    items.push({
      kind: "goal",
      id,
      label: goal.name,
      href: "/goals?focus=" + encodeURIComponent(id),
    });
  }
  return items;
}

// Search terms only. Labels always come from the current locale or the user's portfolio.
const commands: Record<string, string[]> = {
  "/": ["dashboard", "儀表板", "面板", "首頁"],
  "/accounts": [
    "accounts",
    "assets",
    "portfolio",
    "資產",
    "资产",
    "投資組合",
    "投资组合",
    "帳戶",
    "账户",
  ],
  "/goals": ["goals", "目標", "目标"],
  "/stocks": ["watchlist", "stocks", "自選股", "自选股"],
  "/analysis": ["analysis", "分析"],
  "/projections": ["projections", "forecast", "預測", "预测", "財務預測", "财务预测"],
  "/history": ["history", "歷史紀錄", "历史记录"],
  "/settings": ["settings", "preferences", "偏好設定", "偏好设置", "設定", "設置", "设置"],
  "/changelog": ["changelog", "what's new", "更新內容", "更新日志"],
  holding: ["add holding", "new holding", "新增持倉", "新增持仓"],
  account: ["add account", "new account", "新增帳戶", "新增账户"],
  buy: ["record purchase", "buy", "新增買入交易", "新增买入交易", "買進", "买入"],
  cash: ["deposit", "withdraw", "cash", "存款", "提款", "入金", "出金"],
  balance: ["update balance", "更新帳戶餘額", "更新账户余额"],
  privacy: ["toggle privacy mode", "hide", "mask", "隱藏金額", "隐藏金额", "隱私模式", "隐私模式"],
  sidebar: ["toggle sidebar", "側邊欄", "侧边栏"],
  refresh: ["refresh prices", "sync", "update price", "同步", "更新價格", "刷新价格"],
  transactions: ["transactions", "transaction history", "交易紀錄", "交易記錄", "交易记录"],
  logout: ["sign out", "log out", "logout", "登出", "退出登录"],
};

const tickers: Record<string, string[]> = {
  "2330.TW": ["台積電", "台积电", "台積", "台积", "tsmc"],
  TSM: ["台積電", "台积电", "tsmc"],
  AAPL: ["蘋果", "苹果", "apple"],
  NVDA: ["輝達", "英伟达", "nvidia"],
  TSLA: ["特斯拉", "tesla"],
  GOOGL: ["谷歌", "google"],
  GOOG: ["谷歌", "google"],
};

function normalize(value: string) {
  return value.normalize("NFKC").trim().toLowerCase();
}

// Accept one omitted, substituted, extra or transposed letter in longer words.
// Short symbols and arbitrary subsequences are too prone to false positives.
function nearWord(word: string, query: string) {
  if (Math.abs(word.length - query.length) > 1 || word[0] !== query[0]) return false;
  let i = 0;
  while (i < word.length && word[i] === query[i]) i++;
  if (word.length !== query.length) {
    return word.length > query.length
      ? word.slice(i + 1) === query.slice(i)
      : word.slice(i) === query.slice(i + 1);
  }
  return (
    word.slice(i + 1) === query.slice(i + 1) ||
    (word[i] === query[i + 1] &&
      word[i + 1] === query[i] &&
      word.slice(i + 2) === query.slice(i + 2))
  );
}

function score(item: SearchItem, query: string) {
  const symbol = normalize(item.symbol ?? "");
  if (symbol && (symbol === query || symbol.replace(/\.two?$/, "") === query)) return 0;
  const name = normalize(item.label);
  if (name === query) return 1;
  const fields = [name, symbol, normalize(item.detail ?? ""), ...(commands[item.id] ?? [])];
  if (symbol) fields.push(...(tickers[symbol.toUpperCase()] ?? []));
  if (name.includes("元大")) fields.push("yuanta");
  if (name.includes("yuanta")) fields.push("元大");
  if (fields.includes(query)) return 2;
  // Only offer sign-out for a complete label or alias.
  if (item.id === "logout") return Infinity;
  if (fields.some((field) => field.startsWith(query))) return 3;
  if (fields.some((field) => field.includes(query))) return 4;
  if (
    /^[a-z]{5,}$/.test(query) &&
    fields.some((field) => field.split(/[^a-z]+/).some((word) => nearWord(word, query)))
  )
    return 5;
  return Infinity;
}

export function rankMatches<T extends SearchItem>(items: T[], input: string): T[] {
  const query = normalize(input);
  if (!query) return [];
  return items
    .map((item) => ({ item, score: score(item, query) }))
    .filter((match) => Number.isFinite(match.score))
    .sort((a, b) => a.score - b.score)
    .map(({ item }) => item);
}

export const searchPrefixes = {
  ">": "actions",
  "@": "account",
  $: "holding",
  "#": "goal",
} as const;

export function parseCommandQuery(input: string) {
  const text = input.trimStart();
  const prefix = text.charAt(0).normalize("NFKC");
  const scope = searchPrefixes[prefix as keyof typeof searchPrefixes];
  // Keep spaces between words while editing. Matching uses the trimmed term.
  const value = scope ? text.slice(1).trimStart() : input;
  return { scope, prefix: scope ? prefix : "", value, term: value.trim() };
}

export function searchPalette<T extends SearchItem>(
  input: string,
  portfolio: Destination[],
  actions: T[],
  pages: T[],
): (Destination | T)[] {
  const { scope, term } = parseCommandQuery(input);
  const candidates =
    scope === "actions"
      ? actions
      : scope
        ? portfolio.filter((item) => item.kind === scope)
        : [...portfolio, ...actions, ...pages];
  return scope && !term ? candidates : rankMatches<Destination | T>(candidates, term);
}
