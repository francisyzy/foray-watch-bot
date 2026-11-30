
// Chat Wars item codes (used for /sc_{code}_{qty}). Learned codes from
// forwarded /t messages override these.
const ITEM_CODES: Record<string, string> = {
  thread: "01", stick: "02", pelt: "03", bone: "04", coal: "05",
  charcoal: "06", powder: "07", "iron ore": "08", cloth: "09",
  "silver ore": "10", bauxite: "11", cord: "12", "magic stone": "13",
  "wooden shaft": "14", sapphire: "15", solvent: "16", ruby: "17",
  hardener: "18", steel: "19", leather: "20", "bone powder": "21",
  string: "22", coke: "23", "purified powder": "24", "silver alloy": "25",
  "steel mold": "27", "silver mold": "28", "blacksmith frame": "29",
  "artisan frame": "30", rope: "31", "silver frame": "32",
  "metal plate": "33", "metallic fiber": "34", "crafted leather": "35",
  "quality cloth": "36", "stinky sumac": "39", "mercy sassafras": "40",
  "cliff rue": "41", "love creeper": "42", "wolf root": "43",
  "swamp lavender": "44", "white blossom": "45", ilaves: "46",
  ephijora: "47", "storm hyssop": "48", "cave garlic": "49",
  "yellow seed": "50", tecceagrass: "51", "spring bay leaf": "52",
  "ash rosemary": "53", "sanguine parsley": "54", "sun tarragon": "55",
  maccunut: "56", "dragon seed": "57", "queen's pepper": "58",
  "plasma of abyss": "59", "ultramarine dust": "60", "ethereal bone": "61",
  itacory: "62", "assassin vine": "63", kloliarway: "64", astrulic: "65",
  "flammia nut": "66", plexisop: "67", "mammoth dill": "68",
  "silver dust": "69", "mithril alloy": "26", "blacksmith mold": "37",
  "artisan mold": "38", suklencia: "70", eglalica: "71", yoccuran: "72",
  macrider: "73", "sapphire dust": "74", "ruby dust": "75",
  "teclia shot": "76", "pygmy spice": "77", assagane: "78",
  ripheokam: "79", gonitro: "80", "void moss": "81", "mithril ore": "82",
  "forged leather": "83", "reinforced loom": "84", "tempered shaft": "85",
  "rune anvil": "86", "arcane mold": "87", "eminent shard": "88",
  "supreme shard": "89",
};


type Counts = Record<string, number>;
type Listing = { qty: number; rm: string };
type Inv = {
  cap?: number;
  stock?: Counts;
  alchemy?: Counts;
  exchange?: Record<string, Listing>;
  codes?: Record<string, string>;
};

const key = (name: string) => name.trim().toLowerCase();

// "Cloth (2)" lines
function parseCounts(text: string): Counts {
  const out: Counts = {};
  for (const m of text.matchAll(/^(.+?) \((\d+)\)\s*$/gm)) {
    out[key(m[1])] = Number(m[2]);
  }
  return out;
}

// "Stick\n482 x 1000💰 [Selling] /rm_xxx"
function parseExchange(text: string): Record<string, Listing> {
  const out: Record<string, Listing> = {};
  for (const m of text.matchAll(/^(.+)\n(\d+) x \d+💰 \[Selling\] (\/rm_\w+)/gm)) {
    out[key(m[1])] = { qty: Number(m[2]), rm: m[3] };
  }
  return out;
}

// In-memory only (no DB). Lost on cold start / after TTL, so forward
// stock, alchemy, exchange and the trader offer within a few minutes.
const TTL_MS = 15 * 60 * 1000;
const sessions = new Map<number, { inv: Inv; at: number }>();

async function load(id: number): Promise<Inv> {
  const s = sessions.get(id);
  return s && Date.now() - s.at < TTL_MS ? s.inv : {};
}

async function save(id: number, inv: Inv) {
  sessions.set(id, { inv, at: Date.now() });
}

/** Returns a reply string if the forwarded text was handled, else null. */
export async function handleTraderForward(
  id: number,
  text: string,
): Promise<string | null> {
  if (text.startsWith("📦Storage")) {
    const inv = await load(id);
    inv.stock = parseCounts(text);
    await save(id, inv);
    return withSuggest(inv, `📦 Stock saved (${Object.keys(inv.stock).length} items)`);
  }
  if (text.includes("Your deals (") && text.includes("/rm_")) {
    const inv = await load(id);
    inv.exchange = parseExchange(text);
    await save(id, inv);
    return withSuggest(inv, `⚖️ Exchange saved (${Object.keys(inv.exchange).length} listings, treated as cancelled)`);
  }
  const tMatch = text.match(/^(.+) offers now:[\s\S]*\/wtb_(\w+?)(?:_|\s|$)/);
  if (tMatch) {
    const inv = await load(id);
    inv.codes = { ...inv.codes, [key(tMatch[1])]: tMatch[2] };
    await save(id, inv);
    return withSuggest(inv, `Code saved: ${tMatch[1]} = ${tMatch[2]}`);
  }
  // Alchemy list: every non-empty line is "Name (n)"
  const lines = text.split("\n").filter((l) => l.trim());
  if (lines.length > 0 && lines.every((l) => /^.+ \(\d+\)\s*$/.test(l))) {
    const inv = await load(id);
    inv.alchemy = parseCounts(text);
    await save(id, inv);
    return withSuggest(inv, `⚗️ Alchemy saved (${Object.keys(inv.alchemy).length} items)`);
  }
  const offer = text.match(/local trader offered you a deal[\s\S]*?carry (\d+)/);
  if (offer) {
    const inv = await load(id);
    inv.cap = Number(offer[1]);
    await save(id, inv);
    return suggest(inv, inv.cap);
  }
  return null;
}

// If a trader offer is pending, refresh the suggestion after each forward
function withSuggest(inv: Inv, msg: string): string {
  return inv.cap ? `${msg}\n\n${suggest(inv, inv.cap)}` : msg;
}

function suggest(inv: Inv, cap: number): string {
  if (!inv.stock && !inv.alchemy && !inv.exchange) {
    return "🐫 Trader noted. Forward /stock, ⚗️Alchemy and /exchange (within 15 min) and I'll suggest items.";
  }
  const codeOf = (k: string) => inv.codes?.[k] ?? ITEM_CODES[k];
  const inHand: Counts = {};
  for (const c of [inv.stock, inv.alchemy]) {
    for (const [k, v] of Object.entries(c ?? {})) inHand[k] = (inHand[k] ?? 0) + v;
  }
  const listed = (k: string) => inv.exchange?.[k]?.qty ?? 0;
  const names = [...new Set([...Object.keys(inHand), ...Object.keys(inv.exchange ?? {})])]
    .filter((k) => codeOf(k));

  type Pick = { name: string; total: number; cancel: boolean; rank: number[] };
  const picks: Pick[] = names.map((name) => {
    const hand = inHand[name] ?? 0;
    const total = hand + listed(name);
    // 0: already in hand, no cancel; 1: listing covers cap (closest above first);
    // 2: fallback, largest total first
    if (hand >= cap) return { name, total: hand, cancel: false, rank: [0, hand] };
    if (listed(name) && total >= cap) return { name, total, cancel: true, rank: [1, total] };
    return { name, total, cancel: listed(name) > 0, rank: [2, -total] };
  });
  picks.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1]);
  const top = picks.filter((p) => p.total > 0).slice(0, 3);
  if (top.length === 0) return `Trader (cap ${cap}): no sellable items known.`;

  const out = [`🐫 Trader cap ${cap}`];
  top.forEach((p, i) => {
    const sell = Math.min(p.total, cap);
    const name = p.name.replace(/\b\w/g, (c) => c.toUpperCase());
    out.push(
      `${i + 1}. <code>/sc_${codeOf(p.name)}_${sell}</code> ${name}` +
        (p.cancel ? ` (cancel ${name} listing first)` : "") +
        (sell < cap ? ` (only ${sell})` : ""),
    );
  });
  return out.join("\n");
}
