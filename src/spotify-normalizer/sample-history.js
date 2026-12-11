const dayMs = 86400000;
const minuteMs = 60000;
const start = Date.UTC(2019, 11, 30);
const days = (Date.UTC(2026, 0, 3) - start) / dayMs;
const artists = ["Lunar Arcade", "Paper Climbers", "The Quiet Current", "Juniper Static",
  "Velvet Antenna", "Sundial Service", "Northbound Signal", "Hollow Orchard",
  "Parallel Weather", "Copper Kites", "Marble Transit", "Amber Frequencies"];
const newArtists = ["Cobalt Gallery", "Sunday Relay", "Signal Bloom", "Moss Motel", "Poolside Maps",
  "Weather Bureau", "Linden Field", "Offshore Dial", "Woven Stereo", "Open Quarry", "Streetlight Chorus",
  "Mineral Hours", "Low Orbit Club", "Brass Envelope", "Violet Commons", "Hinterland Radio",
  "Golden Median", "Still Harbor", "Flint Cinema", "Apricot Parade"];
const debutDay = (Date.UTC(2025, 0, 8) - start) / dayMs;
const adjectives = ["Afterglow", "Borrowed", "Distant", "Electric", "Glass", "Hidden",
  "Ivory", "Midnight", "Neon", "Quiet", "Silver", "Slow"];
const nouns = ["Bridges", "Clouds", "Frequencies", "Gardens", "Horizon", "Islands",
  "Lanterns", "Lines", "Maps", "Motion", "Roads", "Tides"];

export function buildSampleHistory() {
  let seed = 90210;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const integer = (limit) => Math.floor(random() * limit);
  const events = [];

  function track(index, discovery = 0) {
    const artist = discovery >= debutDay && index % 3 !== 0
      ? newArtists[index % newArtists.length] : artists[index % artists.length];
    const title = `${adjectives[index % adjectives.length]} ${nouns[Math.floor(index / adjectives.length) % nouns.length]}`;
    const volume = Math.floor(index / (adjectives.length * nouns.length)) + 1;
    return {
      spotify_track_uri: `spotify:track:AppMoggedSample${index + 1}`,
      master_metadata_track_name: volume === 1 ? title : `${title} ${volume}`,
      master_metadata_album_artist_name: artist,
      master_metadata_album_album_name: `${nouns[(index + Math.floor(index / 12)) % nouns.length]} Sessions`,
    };
  }

  function play(metadata, day, minute, skip = false) {
    events.push({
      ...metadata,
      ts: new Date(start + day * dayMs + minute * minuteMs).toISOString(),
      skipped: skip,
      ms_played: skip ? 6000 + integer(22000) : 133000 + integer(119000),
    });
  }

  const favorites = Array.from({ length: 16 }, (_, index) => track(index));
  for (let day = 0; day < days; day++) {
    // Recurring morning and evening sessions keep the coverage continuous.
    play(favorites[integer(favorites.length)], day, 420 + integer(135));
    const weekday = new Date(start + day * dayMs).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    for (let repeat = 0; repeat < (weekend ? 4 : 2); repeat++) {
      const seasonalFavorite = (integer(8) + Math.floor(day / 110)) % favorites.length;
      play(favorites[seasonalFavorite], day, (weekend ? 900 : 1060) + repeat * 13 + integer(13));
    }
  }

  let index = favorites.length;
  for (let discovery = 2; discovery < days; discovery += 2 + integer(4)) {
    const metadata = track(index++, discovery);
    play(metadata, discovery, 1080 + integer(240));
    const affinity = random();
    if (affinity < .22) continue;
    const fading = random() < .7;
    for (let age = 1; age < 730 && discovery + age < days; age++) {
      const momentum = fading ? .6 * Math.exp(-age / 32) + .035 : .13 + .07 * Math.cos(age / 38);
      const rediscovery = age >= 300 && age < 326 && affinity > .85 ? .32 : 0;
      const rate = (momentum + rediscovery) * affinity * (age > 365 ? .36 : 1);
      if (random() >= rate) continue;
      const burst = age < 40 && affinity > .92 && random() < .35 ? 2 : 1;
      for (let repeat = 0; repeat < burst; repeat++) {
        play(metadata, discovery + age, 650 + repeat * 20 + integer(18) + integer(660), random() < .06);
      }
    }
  }
  return events.sort((a, b) => a.ts.localeCompare(b.ts));
}
