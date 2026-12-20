import { describe, expect, it } from "vitest";
import { periodChanges } from "@/components/dashboard/period-changes";
import {
  DEFAULT_TREND_RANGE,
  TREND_RANGES,
  findChartPoint,
  rangeCutoff,
  trendChartData,
  trendPeriodChange,
  trendWindow,
} from "@/components/dashboard/trend-chart-utils";

const data = [
  { date: "2026-01-01", netWorth: 100 },
  { date: "2026-02-01", netWorth: 120 },
];

describe("findChartPoint", () => {
  it("returns the point on a matching date", () => {
    expect(findChartPoint(data, "2026-02-01")).toEqual({ date: "2026-02-01", netWorth: 120 });
  });

  it("returns undefined for a date not in the series (out of range / no snapshot)", () => {
    expect(findChartPoint(data, "2026-03-01")).toBeUndefined();
  });

  it("returns undefined when there is no active date", () => {
    expect(findChartPoint(data, null)).toBeUndefined();
  });
});

describe("trend range table", () => {
  it("opens on the latest 90 days", () => {
    const initial = TREND_RANGES.find((r) => r.label === DEFAULT_TREND_RANGE);

    expect(initial).toBeDefined();
    expect(initial?.days).toBe(90);
    expect(initial?.ytd).toBeUndefined();
  });

  it("offers windows from one month through the full series", () => {
    expect(TREND_RANGES.map((r) => r.label)).toEqual(["1M", "3M", "6M", "YTD", "1Y", "All"]);
    expect(TREND_RANGES.find((r) => r.label === "All")?.days).toBe(Infinity);
    expect(TREND_RANGES.find((r) => r.label === "YTD")?.ytd).toBe(true);
  });
});

describe("trendWindow", () => {
  const snaps = [
    { date: "2026-07-02", netWorth: 90 },
    { date: "2026-07-03", netWorth: 100 },
    { date: "2026-07-04", netWorth: 140 },
    { date: "2026-09-30", netWorth: 120 },
  ];
  const cutoff = new Date("2026-07-04T00:00:00Z");

  it("starts at the first snapshot on or after the cutoff (History)", () => {
    expect(trendWindow(snaps, cutoff, false)[0].date).toBe("2026-07-04");
  });

  it("opens on the last close before the cutoff, like periodChanges (dashboard)", () => {
    expect(trendWindow(snaps, cutoff, true)[0].date).toBe("2026-07-03");
  });

  it("keeps only the opening close when nothing falls inside the range", () => {
    expect(trendWindow(snaps, new Date("2026-12-01T00:00:00Z"), true)).toEqual([snaps[3]]);
    expect(trendWindow(snaps, new Date("2026-12-01T00:00:00Z"), false)).toEqual([]);
  });
});

describe("trendChartData", () => {
  const series = [
    { date: "a", netWorth: 100 },
    { date: "b", netWorth: 110 },
    { date: "live", netWorth: 120 },
  ];

  it("marks the last two points as the live segment in the plotted unit", () => {
    expect(trendChartData(series, false, true).map((p) => p.liveSegment)).toEqual([
      undefined,
      110,
      120,
    ]);
    expect(trendChartData(series, true, true).map((p) => p.liveSegment)).toEqual([
      undefined,
      10,
      20,
    ]);
  });

  it("never plots dollar amounts as percents when the opening balance is zero", () => {
    const zero = [{ date: "a", netWorth: 0 }, ...series.slice(2)];
    const points = trendChartData(zero, true, true);
    expect(points.every((p) => p.netWorthPct === undefined && p.liveSegment === undefined)).toBe(
      true,
    );
  });

  it("adds no live segment without a live point", () => {
    expect(trendChartData(series, false, false).some((p) => "liveSegment" in p)).toBe(false);
  });
});

describe("rangeCutoff", () => {
  const range = (label: string) => TREND_RANGES.find((r) => r.label === label)!;
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  it("opens the dashboard 1Y the day after the same date last year, across a leap day", () => {
    expect(iso(rangeCutoff(range("1Y"), day("2024-10-01"), true))).toBe("2023-10-02");
    // With the opening close, the baseline is the last snapshot on or before 2023-10-01,
    // the same one periodChanges' trailing year uses.
    const snaps = [
      { date: "2023-10-01", netWorth: 100 },
      { date: "2023-10-02", netWorth: 140 },
    ];
    expect(trendWindow(snaps, rangeCutoff(range("1Y"), day("2024-10-01"), true), true)[0]).toEqual(
      snaps[0],
    );
  });

  it("clamps Feb 29 to Feb 28 of the previous year", () => {
    expect(iso(rangeCutoff(range("1Y"), day("2024-02-29"), true))).toBe("2023-03-01");
  });

  it("keeps the fixed-width window for History and other ranges", () => {
    expect(iso(rangeCutoff(range("1Y"), day("2024-10-01"), false))).toBe("2023-10-03");
    expect(iso(rangeCutoff(range("3M"), day("2024-10-01"), true))).toBe("2024-07-04");
    expect(iso(rangeCutoff(range("YTD"), day("2024-10-01"), true))).toBe("2024-01-01");
  });
});

describe("trendPeriodChange", () => {
  const snap = (date: string, netWorth: number) => ({ date, netWorth });

  it("rounds the delta to cents before the percent, like periodChanges", () => {
    expect(trendPeriodChange([snap("2026-01-01", 1)], 1.006, "2026-02-01")).toEqual({
      delta: 0.01,
      pct: 1,
    });
  });

  it("ends at the live balance even when it is within a cent of the last snapshot", () => {
    const change = trendPeriodChange(
      [snap("2026-01-01", 100), snap("2026-02-01", 100.499)],
      100.501,
      "2026-02-01",
    );
    expect(change?.delta).toBe(0.5);
  });

  it("has no change when the only opening snapshot is today's (new user)", () => {
    expect(trendPeriodChange([snap("2026-02-01", 100)], 120, "2026-02-01")).toBeNull();
  });

  it("keeps History's last-snapshot endpoint without a live balance", () => {
    expect(trendPeriodChange([snap("2026-01-01", 100), snap("2026-02-01", 110)])).toEqual({
      delta: 10,
      pct: 10,
    });
    expect(trendPeriodChange([snap("2026-01-01", 100)])).toBeNull();
  });
});

describe("dashboard trend matches the period-changes card", () => {
  const now = new Date("2026-12-20T04:00:00Z"); // Taipei noon
  const opened = "2026-12-01"; // the card's "week" baseline for this `now`
  const card = (opening: number, live: number) => {
    const row = periodChanges([{ date: opened, netWorth: opening }], live, now).find(
      (r) => r.date === opened,
    )!;
    return { delta: row.amount! + 0, pct: row.percent === null ? null : row.percent + 0 };
  };

  const cases: [number, number][] = [
    [1000, 1000.35],
    [1, 1.0049999],
    [100, 100.4949999],
    [100, 99.999],
    [100, 100.005],
    [1, 1.006],
    [100.499, 100.501],
    [-250.1, 12.345],
    [0, 5],
    [-24747.1987, 3925.370799999997], // decimal precision mismatch seen in CI
  ];
  for (let i = 0; i < 300; i++) {
    const r = () => Math.round(Math.random() * 1e9) / 1e4;
    cases.push([r() - 5e4, r() - 5e4]);
  }

  it.each(cases)("badge and chart percent equal the card for %d -> %d", (opening, live) => {
    const series = [{ date: opened, netWorth: opening }];
    const expected = card(opening, live);
    expect(trendPeriodChange(series, live, "2026-12-20")).toEqual(expected);
    const point = trendChartData([...series, { date: "live", netWorth: live }], true, true, true);
    expect(point.at(-1)?.netWorthPct).toBe(expected.pct ?? undefined);
  });

  it("History keeps its unrounded percent", () => {
    const series = [
      { date: "2026-12-01", netWorth: 1 },
      { date: "2026-12-19", netWorth: 1.006 },
    ];
    expect(trendPeriodChange(series)?.pct).toBeCloseTo(0.6);
    expect(trendChartData(series, true, false).at(-1)?.netWorthPct).toBeCloseTo(0.6);
  });
});
