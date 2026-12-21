import { describe, expect, it } from "vitest";
import {
  parseCommandQuery,
  portfolioDestinations,
  rankMatches,
  searchPalette,
  type SearchItem,
} from "@/lib/command-search";

const items = portfolioDestinations({
  accounts: [
    {
      id: "1",
      name: "Yuanta",
      currency: "TWD",
      holdings: [
        { id: "h1", name: "Taiwan Semiconductor", symbol: "2330.TW" },
        { id: "h2", name: "Apple Inc.", symbol: "AAPL" },
      ],
    },
    {
      id: "2",
      name: "Brokerage",
      currency: "USD",
      holdings: [{ id: "h3", name: "Apple Inc.", symbol: "AAPL" }],
    },
  ],
  stocks: [{ id: "w1", name: "Apple Inc.", symbol: "AAPL" }],
  goals: [{ id: "g1", name: "Retirement" }],
});
const ids = (query: string, entries: SearchItem[] = items) =>
  rankMatches(entries, query).map((entry) => entry.id);

describe("desktop command search", () => {
  it("orders exact symbols, exact names, prefixes, substrings and conservative typos", () => {
    expect(
      ids("saldo", [
        { id: "typo", label: "Salto" },
        { id: "substring", label: "My Saldo" },
        { id: "prefix", label: "Saldo account" },
        { id: "name", label: "Saldo" },
        { id: "ticker", symbol: "SALDO", label: "Fund" },
      ]),
    ).toEqual(["ticker", "name", "prefix", "substring", "typo"]);
  });

  it("keeps each holding and the watchlist destination distinct", () => {
    const matches = rankMatches(items, " aapl ");
    expect(matches.map((item) => item.href)).toEqual([
      "/accounts/1?focus=holding-h2",
      "/accounts/2?focus=holding-h3",
      "/stocks?focus=stock-w1",
    ]);
    expect(matches.map((item) => item.context)).toEqual(["Yuanta", "Brokerage", undefined]);
    for (const term of ["蘋果", "苹果", "Apple", "ＡＡＰＬ"])
      expect(rankMatches(items, term)).toEqual(matches);
  });

  it("resolves aliases only to existing securities and matches accounts and goals", () => {
    for (const term of ["台積電", "台积电", "tsmc", "2330", "2330.tw"])
      expect(ids(term)).toEqual(["holding-h1"]);
    expect(ids("輝達")).toEqual([]);
    expect(ids("元大")).toEqual(["account-1"]);
    expect(ids("usd")).toEqual(["account-2"]);
    expect(rankMatches(items, "retire")[0].href).toBe("/goals?focus=goal-g1");
  });

  it("finds commands across locales without loose subsequence matches", () => {
    const commands = [
      { id: "holding", label: "新增持倉" },
      { id: "account", label: "新增帳戶" },
      { id: "/settings", label: "設定" },
      { id: "/analysis", label: "Analysis" },
      { id: "open", label: "Open command palette" },
    ];
    for (const term of ["add", "new", "新增"])
      expect(ids(term, commands)).toEqual(["holding", "account"]);
    expect(ids("分析", commands)).toEqual(["/analysis"]);
    expect(ids("setings", commands)).toEqual(["/settings"]);
    expect(ids("settigns", commands)).toEqual(["/settings"]);
    for (const term of ["AAPL", "apl", " ", "[.*"]) expect(ids(term, commands)).toEqual([]);
  });
  it("resolves desktop command aliases in any locale and respects action scope", () => {
    const pages = [
      { id: "/accounts", label: "帳戶" },
      { id: "/settings", label: "設定" },
      { id: "/projections", label: "財務預測" },
    ];
    const actions = [
      { id: "refresh", label: "更新價格" },
      { id: "privacy", label: "隱私模式" },
      { id: "transactions", label: "查看交易紀錄" },
      { id: "logout", label: "登出" },
    ];
    for (const [query, id] of [
      ["portfolio", "/accounts"],
      ["assets", "/accounts"],
      ["preferences", "/settings"],
      ["forecast", "/projections"],
      ["> sync", "refresh"],
      ["update price", "refresh"],
      ["hide", "privacy"],
      ["> mask", "privacy"],
      ["transactions", "transactions"],
      ["> 交易记录", "transactions"],
      ["LOG OUT", "logout"],
      ["> logout", "logout"],
      ["sign out", "logout"],
      ["登出", "logout"],
    ]) {
      expect(
        searchPalette(query, [], actions, pages).map((entry) => entry.id),
        query,
      ).toEqual([id]);
    }
    for (const query of ["log", "out", "logot", "sign", "> portfolio", "$ transactions"]) {
      expect(searchPalette(query, [], actions, pages), query).toEqual([]);
    }
  });

  it("finds account actions from English and Chinese terms", () => {
    const commands = [
      { id: "buy", label: "Record purchase" },
      { id: "cash", label: "存款／提款" },
      { id: "balance", label: "Update balance" },
    ];
    for (const term of ["買入", "买入", "buy"]) expect(ids(term, commands)).toEqual(["buy"]);
    for (const term of ["deposit", "withdraw", "入金"])
      expect(ids(term, commands)).toEqual(["cash"]);
    for (const term of ["餘額", "余额", "balance"])
      expect(ids(term, commands)).toEqual(["balance"]);
  });
});

describe("command search scopes", () => {
  const actions = [{ id: "account", label: "Add account" }];
  const pages = [{ id: "/accounts", label: "Accounts" }];
  const results = (q: string) => searchPalette(q, items, actions, pages).map((entry) => entry.id);
  it("separates a leading scope from the editable text without losing trailing spaces", () => {
    expect(parseCommandQuery("  ＄   台積電 ")).toEqual({
      prefix: "$",
      scope: "holding",
      value: "台積電 ",
      term: "台積電",
    });
    expect(parseCommandQuery("> new ")).toMatchObject({ prefix: ">", value: "new ", term: "new" });
    expect(parseCommandQuery("＠")).toMatchObject({ scope: "account", value: "" });
    expect(parseCommandQuery("Reach $100k")).toEqual({
      prefix: "",
      scope: undefined,
      value: "Reach $100k",
      term: "Reach $100k",
    });
  });

  it("restricts searches even when labels overlap and matches localized aliases", () => {
    expect(results("> add")).toEqual(["account"]);
    expect(results("> account")).toEqual(["account"]);
    expect(results("@ 元大")).toEqual(["account-1"]);
    expect(results("＠usd")).toEqual(["account-2"]);
    expect(results("$蘋果")).toEqual(["holding-h2", "holding-h3"]);
    expect(results("＄ 2330")).toEqual(["holding-h1"]);
    expect(results("# retire")).toEqual(["goal-g1"]);
    expect(results("#AAPL")).toEqual([]);
    expect(results("AAPL")).toEqual(["holding-h2", "holding-h3", "stock-w1"]);
  });
  it("lists a whole scope for a bare prefix", () => {
    expect(results(">")).toEqual(["account"]);
    expect(results("@ ")).toEqual(["account-1", "account-2"]);
    expect(results("$")).toEqual(["holding-h1", "holding-h2", "holding-h3"]);
    expect(results("#")).toEqual(["goal-g1"]);
    expect(results("")).toEqual([]);
  });
});
