// Does the AI's 1-10 score for a Shorts candidate predict how the uploaded Short actually did? Each clip made from a candidate
// is linked to the video it became; the video's quality score (percentile among my own Shorts) is the "actual" side.

export type ValidationPair = {
  clipId: string;
  title: string;
  videoId: string;
  videoTitle: string;
  aiScore: number;
  /** quality score 0-100 of the uploaded video within my channel */
  actual: number;
  viewsPerDay: number;
};

export type Verdict = "insufficient" | "good" | "weak" | "none" | "inverse";

export type Validation = {
  /** clips linked to an uploaded video */
  linked: number;
  /** of those, unambiguous links with valid video and AI scores (7+ days old) */
  rated: number;
  pairs: ValidationPair[];
  /** Spearman rank correlation between AI score and actual score; null with fewer than 3 pairs or no spread on one side */
  rho: number | null;
  verdict: Verdict;
  /** average actual score of the higher- and lower-AI-scored half; null below 4 pairs or when the split crosses a tie */
  halves: { high: number; low: number } | null;
};

export const MIN_PAIRS = 5;

/** Ranks from 1, ties share their average rank. */
export function ranks(xs: number[]): number[] {
  const order = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k][1]] = rank;
    i = j + 1;
  }
  return out;
}

/** Spearman's rho (Pearson correlation of the ranks); null when either side has no variation or fewer than 3 points. */
export function spearman(xs: number[], ys: number[]): number | null {
  if (xs.length !== ys.length || xs.length < 3 || !xs.every(Number.isFinite) || !ys.every(Number.isFinite)) return null;
  const a = ranks(xs);
  const b = ranks(ys);
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  if (da === 0 || db === 0) return null;
  return Math.round((num / Math.sqrt(da * db)) * 100) / 100;
}

export type ClipLink = { id: string; title: string; aiScore: number; videoId?: string };
export type VideoPerf = { id: string; title: string; score: number | null; viewsPerDay: number };

export function validateClips(clips: ClipLink[], videos: VideoPerf[]): Validation {
  const byId = new Map(videos.map((v) => [v.id, v]));
  const linkedClips = clips.filter((c) => c.videoId);
  const counts = (ids: string[]) => {
    const result = new Map<string, number>();
    for (const id of ids) result.set(id, (result.get(id) ?? 0) + 1);
    return result;
  };
  const videoCounts = counts(videos.map((v) => v.id));
  const linkCounts = counts(linkedClips.map((c) => c.videoId!));
  const clipCounts = counts(clips.map((c) => c.id));
  const pairs: ValidationPair[] = [];
  for (const c of linkedClips) {
    const v = byId.get(c.videoId!);
    // Ambiguous records are excluded rather than choosing an arbitrary winner.
    if (!v || videoCounts.get(v.id) !== 1 || linkCounts.get(v.id) !== 1 || clipCounts.get(c.id) !== 1) continue;
    if (!Number.isFinite(c.aiScore) || c.aiScore < 1 || c.aiScore > 10) continue;
    if (v.score === null || !Number.isFinite(v.score) || v.score < 0 || v.score > 100) continue;
    if (!Number.isFinite(v.viewsPerDay) || v.viewsPerDay < 0) continue;
    pairs.push({
      clipId: c.id,
      title: c.title,
      videoId: v.id,
      videoTitle: v.title,
      aiScore: c.aiScore,
      actual: v.score,
      viewsPerDay: Math.round(v.viewsPerDay),
    });
  }

  const rho = pairs.length >= 3 ? spearman(pairs.map((p) => p.aiScore), pairs.map((p) => p.actual)) : null;
  let verdict: Verdict = "insufficient";
  if (pairs.length >= MIN_PAIRS && rho !== null) verdict = rho >= 0.5 ? "good" : rho >= 0.2 ? "weak" : rho > -0.2 ? "none" : "inverse";

  let halves: Validation["halves"] = null;
  if (pairs.length >= 4) {
    const sorted = [...pairs].sort((a, b) => b.aiScore - a.aiScore);
    const h = Math.floor(sorted.length / 2);
    const avg = (xs: ValidationPair[]) => Math.round(xs.reduce((s, p) => s + p.actual, 0) / xs.length);
    // Do not split equal AI scores across the two groups (or the omitted middle).
    if (sorted[h - 1].aiScore > sorted[h].aiScore &&
        sorted[sorted.length - h - 1].aiScore > sorted[sorted.length - h].aiScore) {
      halves = { high: avg(sorted.slice(0, h)), low: avg(sorted.slice(sorted.length - h)) };
    }
  }
  return { linked: linkedClips.length, rated: pairs.length, pairs, rho, verdict, halves };
}

export const VERDICT_TEXT: Record<Verdict, string> = {
  insufficient: `유효한 연결 영상이 ${MIN_PAIRS}개 미만이거나 점수 변동이 없어 탐색적 상관을 판단할 수 없습니다.`,
  good: "현재 표본에서 양의 순위 상관이 관찰됩니다(탐색적 결과). 예측 성능이나 인과관계를 입증하지 않습니다.",
  weak: "현재 표본에서 약한 양의 순위 상관이 관찰됩니다. 탐색적 결과입니다.",
  none: "현재 표본에서 뚜렷한 순위 상관이 관찰되지 않습니다. 관계가 없다는 증거는 아닙니다.",
  inverse: "현재 표본에서 음의 순위 상관이 관찰됩니다. 탐색적 결과이며 추가 검증이 필요합니다.",
};
