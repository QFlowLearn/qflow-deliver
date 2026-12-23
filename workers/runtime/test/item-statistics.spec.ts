import { describe, expect, it } from "vitest";
import { itemStatistics } from "../src/routes/instructor/services/item-statistics";
import { statisticalReasons } from "../src/routes/instructor/services/exam-review";

function sample(pairs: [number | null, number | null][]) {
  return pairs.flatMap(([credit, rest], i) => [
    {
      attempt_result_id: String(i),
      item_id: "question",
      score: credit,
      max_score: 1,
      base_score: null,
      base_max_score: null,
    },
    {
      attempt_result_id: String(i),
      item_id: "rest",
      score: rest,
      max_score: 10,
      base_score: null,
      base_max_score: null,
    },
  ]);
}
const criteria = { maxCorrectPercent: 40, belowCorrelation: 0 };

describe("corrected point-biserial", () => {
  it.each([
    {
      name: "perfect positive",
      pairs: [
        [0, 0],
        [0, 0],
        [1, 2],
        [1, 2],
      ],
      expected: 1,
    },
    {
      name: "perfect negative",
      pairs: [
        [0, 2],
        [1, 1],
        [0, 2],
        [1, 1],
      ],
      expected: -1,
    },
    {
      name: "orthogonal despite item credit in total",
      pairs: [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ],
      expected: 0,
    },
    {
      name: "partial association",
      pairs: [
        [1, 1],
        [0, 2],
        [1, 3],
        [0, 4],
      ],
      expected: -0.4472135954999579,
    },
  ] as { name: string; pairs: [number, number][]; expected: number }[])(
    "measures $name using points outside the question",
    ({ pairs, expected }) => {
      const stats = itemStatistics(sample(pairs), "original").get("question")!;
      expect(stats.sampleSize).toBe(4);
      expect(stats.pointBiserial).toBeCloseTo(expected, 12);
      expect(statisticalReasons(stats, criteria)).toEqual(expected < 0 ? ["correlation"] : []);
    },
  );

  it.each([
    {
      pairs: [
        [1, 0.1],
        [0, 0.1],
      ],
      why: "No variation in remaining scores",
    },
    { pairs: [[0, 2]], why: "Fewer than two complete attempts" },
    {
      pairs: [
        [1, 1],
        [1, 2],
      ],
      why: "No variation in item credit",
    },
    {
      pairs: [
        [1, 2],
        [0, 2],
      ],
      why: "No variation in remaining scores",
    },
    {
      pairs: [
        [0.5, 2],
        [0, 3],
      ],
      why: "Requires binary, one-point scoring",
    },
    {
      pairs: [
        [null, 1],
        [null, 2],
      ],
      why: "No scored responses",
    },
  ] as { pairs: [number | null, number][]; why: string }[])("reports $why", ({ pairs, why }) => {
    const stats = itemStatistics(sample(pairs), "original").get("question");
    expect(stats).toMatchObject({ pointBiserial: null, unavailable: why });
  });
  it("retains scored omissions, drops incomplete pairs and refuses to pool different forms", () => {
    const rows = sample([
      [0, 3],
      [1, 2],
      [1, null],
      [null, 2],
    ]);
    expect(itemStatistics(rows, "current").get("question")).toMatchObject({
      pointBiserial: -1,
      scored: 3,
      fullCredit: 2,
      sampleSize: 2,
    });
    rows[1].item_id = "other";
    expect(itemStatistics(rows, "current").get("question")).toMatchObject({
      pointBiserial: null,
      sampleSize: 0,
      unavailable: "Different exam forms cannot be pooled",
    });
  });
  it("compares full precision against strict and inclusive thresholds", () => {
    const pairs: [number, number][] = Array.from({ length: 80 }, (_, i) => [i < 32 ? 1 : 0, i % 2]);
    const at = itemStatistics(sample(pairs), "original").get("question")!;
    expect(statisticalReasons(at, criteria)).toEqual(["difficulty"]);
    pairs[32] = [1, 1];
    expect(
      statisticalReasons(itemStatistics(sample(pairs), "original").get("question")!, criteria),
    ).toEqual([]);
    const near = itemStatistics(
      sample([
        [0, 1],
        [0, 3],
        [1, 1],
        [1, 2.99999],
      ]),
      "original",
    ).get("question")!;
    expect(near.pointBiserial).toBeLessThan(0);
    expect(near.pointBiserial).toBeGreaterThan(-0.00001);
    expect(statisticalReasons(near, criteria)).toEqual(["correlation"]);
    expect(statisticalReasons(near, { maxCorrectPercent: null, belowCorrelation: null })).toEqual(
      [],
    );
  });
});
