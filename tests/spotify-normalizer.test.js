import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import {
  createPlaylist, finishAuthorization, loadSession, orderedUris, saveSession, startAuthorization,
} from "../src/spotify-normalizer/spotify.js";

const result = { reportingYear: 2026, tracks: [
  { spotify_track_uri: "spotify:track:A" }, { spotify_track_uri: "spotify:track:B" },
  { spotify_track_uri: "spotify:track:A" }, { spotify_track_uri: null },
] };
const browserStorage = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key) };
};
const active = () => {
  const storage = browserStorage();
  saveSession({ result, accessToken: "fake-token", expires: Date.now() + 60_000 }, storage);
  return storage;
};

test("sign-in uses S256, exact callback and private scope; a valid callback exchanges the code once", async () => {
  const storage = browserStorage();
  const url = new URL(await startAuthorization(result, new URL("https://appmogged.com/spotify-normalizer/"), storage));
  const session = loadSession(storage);
  assert.equal(url.searchParams.get("scope"), "playlist-modify-private");
  assert.equal(url.searchParams.get("redirect_uri"), "https://appmogged.com/spotify-normalizer/callback");
  assert.equal(url.searchParams.get("code_challenge"),
    createHash("sha256").update(session.verifier).digest("base64url"));
  let exchanges = 0;
  const params = new URLSearchParams({ state: session.state, code: "fake-code" });
  const exchange = async (request, options) => {
    exchanges += 1;
    assert.equal(request, "https://accounts.spotify.com/api/token");
    assert.equal(options.body.get("redirect_uri"), url.searchParams.get("redirect_uri"));
    return Response.json({ access_token: "token", expires_in: 3600 });
  };
  await finishAuthorization(params, storage, exchange);
  await finishAuthorization(params, storage, exchange);
  assert.equal(exchanges, 1);
  assert.equal(loadSession(storage).accessToken, "token");
  assert.equal(loadSession(storage).verifier, undefined);
});

test("mismatched callback and declined consent leave the result available", async () => {
  for (const decline of [false, true]) {
    const storage = browserStorage();
    await startAuthorization(result, new URL("http://127.0.0.1:4173/spotify-normalizer/"), storage);
    const session = loadSession(storage);
    const params = new URLSearchParams({ state: decline ? session.state : "bad", error: "access_denied" });
    await finishAuthorization(params, storage, () => assert.fail("unexpected token exchange"));
    assert.deepEqual(loadSession(storage).result, result);
    assert.equal(loadSession(storage).state, undefined);
  }
});

test("creates privately, preserves order and retries insertion on the same playlist", async () => {
  const storage = active();
  assert.deepEqual(orderedUris(result), ["spotify:track:A", "spotify:track:B"]);
  const calls = [];
  const send = async (request, options) => {
    calls.push(request);
    const body = JSON.parse(options.body);
    if (request.endsWith("/me/playlists")) {
      assert.equal(body.public, false);
      assert.equal(body.collaborative, false);
      return Response.json({ id: "CreatedPlaylist" }, { status: 201 });
    }
    assert.deepEqual(body, { uris: orderedUris(result) });
    return calls.length === 2 ? new Response(null, { status: 400 }) : Response.json({ snapshot_id: "id" });
  };
  await assert.rejects(createPlaylist("Normalized 100 - 2026", storage, send), /rejected/);
  const saved = await createPlaylist("Normalized 100 - 2026", storage, send);
  assert.equal(saved.phase, "complete");
  assert.equal(saved.accessToken, undefined);
  assert.deepEqual(calls, [
    "https://api.spotify.com/v1/me/playlists",
    "https://api.spotify.com/v1/playlists/CreatedPlaylist/items",
    "https://api.spotify.com/v1/playlists/CreatedPlaylist/items",
  ]);
});

test("an ambiguous create failure blocks duplicate playlist attempts", async () => {
  const storage = active();
  await assert.rejects(createPlaylist("Example", storage, () => Promise.reject(new Error())), /interrupted/);
  await assert.rejects(createPlaylist("Example", storage, () => assert.fail("duplicate call")), /check the playlist/i);
});

test("rank flow links canonical IDs and calculates displacement for shared tracks only", async () => {
  const { compareFlow } = await import("../src/spotify-normalizer/rank-flow.js");
  const rows = (ids) => ids.map((id, i) => ({ id, rank: i + 1, track: "Same title" }));
  const output = compareFlow({ tracks: rows(["a", "b", "c", "e"]), states: { d: "Outside the top 100" } },
    { tracks: rows(["b", "a", "c", "d"]), states: { e: "Outside this year's discovery cohort" } });
  assert.deepEqual(output.totals, { shared: 3, gain: 1, loss: 1, same: 1, entered: 1, exited: 1, displacement: 2 });
  assert.equal(output.overlap, 3 / 5);
  assert.equal(output.meanDisplacement, 2 / 3);
  assert.equal(output.links.find((link) => link.id === "e").rightState, "Outside this year's discovery cohort");
  assert.equal(output.links.find((link) => link.id === "d").delta, null);
});

test("raw-only report does not create an estimated plays series", async () => {
  const { chartSpecs } = await import("../src/spotify-normalizer/report.js");
  const specs = chartSpecs({ tracks: [], rawTracks: [{ rank: 1, track: "Example", trackplays: 8 }],
    dashboard: { monthly: [{ month: 2, plays: 8, discoveries: 1 }], artists: [], albums: [],
      rankGains: [], lifecycle: [], benchmarks: [] } });
  assert.deepEqual(specs.discoveries[0].points,
    [{ group: "Calendar-year plays", key: "1", value: 8, label: "Example" }]);
  assert.equal(specs.activity[0].points.length, 1);
  assert.equal(specs.model[0].points.length, 0);
});
