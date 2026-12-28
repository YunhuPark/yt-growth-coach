import assert from "node:assert/strict";
import { test } from "node:test";
import { spearman, validateClips, VERDICT_TEXT, type ClipLink, type VideoPerf } from "../src/lib/channel/clipValidation";

const clip = (i: number, aiScore = i, videoId = `v${i}`): ClipLink => ({ id: `c${i}`, title: `clip ${i}`, aiScore, videoId });
const video = (i: number, score: number | null = i * 10, viewsPerDay = 100): VideoPerf => ({ id: `v${i}`, title: `video ${i}`, score, viewsPerDay });

test("duplicate links cannot inflate the sample size", () => {
  const result = validateClips([clip(1), clip(2), clip(3), clip(4), clip(5, 5, "v4")], [1,2,3,4].map(i => video(i)));
  assert.equal(result.linked, 5);
  assert.equal(result.rated, 3);
  assert.equal(result.verdict, "insufficient");
});
test("duplicate performance records are excluded, independent of order", () => {
  const clips = [clip(1), clip(2)];
  const videos = [video(1), video(1, 99), video(2)];
  assert.deepEqual(validateClips(clips, videos).pairs, validateClips(clips, [...videos].reverse()).pairs);
  assert.equal(validateClips(clips, videos).rated, 1);
});
test("invalid AI scores are excluded", () => {
  const clips = [clip(1, NaN), clip(2, Infinity), clip(3, 0), clip(4, 11), clip(5, 10)];
  assert.equal(validateClips(clips, [1,2,3,4,5].map(i => video(i))).rated, 1);
});
test("invalid performance scores and views are excluded", () => {
  const videos = [video(1, NaN), video(2, -1), video(3, 101), video(4, 20, -1), video(5, 20, Infinity), video(6, 0)];
  assert.equal(validateClips([1,2,3,4,5,6].map(i => clip(i)), videos).rated, 1);
});
test("fractional quality scores retain their rank", () => {
  const result = validateClips([1,2,3].map(i => clip(i)), [video(1, 50.1), video(2, 50.2), video(3, 50.3)]);
  assert.equal(result.rho, 1);
});
test("non-finite correlation inputs are rejected", () => {
  assert.equal(spearman([1, 2, NaN], [1, 2, 3]), null);
  assert.equal(spearman([1, 2, 3], [1, Infinity, 3]), null);
});
test("ties at the high-low split do not produce an arbitrary comparison", () => {
  const clips = [clip(1, 9), clip(2, 5), clip(3, 5), clip(4, 1)];
  const videos = [1,2,3,4].map(i => video(i));
  assert.equal(validateClips(clips, videos).halves, null);
  assert.equal(validateClips([...clips].reverse(), videos).halves, null);
});
test("valid distinct scores preserve existing descriptive behavior", () => {
  const result = validateClips([1,2,3,4,5,6].map(i => clip(i)), [1,2,3,4,5,6].map(i => video(i)));
  assert.equal(result.rho, 1);
  assert.equal(result.verdict, "good");
  assert.deepEqual(result.halves, {high: 50, low: 20});
});
test("constant scores cannot produce a correlation or halves", () => {
  const result = validateClips([1,2,3,4,5].map(i => clip(i, 5)), [1,2,3,4,5].map(i => video(i)));
  assert.equal(result.rho, null);
  assert.equal(result.halves, null);
  assert.equal(result.verdict, "insufficient");
});
test("positive verdict explicitly labels exploratory evidence", () => {
  assert.match(VERDICT_TEXT.good, /탐색/);
});
