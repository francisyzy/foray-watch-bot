import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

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

// Item weight by code (default 1); caravan capacity is in weight units.
const WEIGHTS: Record<string, number> = {
  "08": 2, "10": 2, "11": 2, "12": 2, "15": 2, "16": 2, "17": 2, "18": 2,
  "19": 2, "25": 3, "26": 3, "27": 2, "28": 2, "29": 3, "30": 3, "32": 2,
  "33": 2, "34": 2, "36": 2, "37": 3, "38": 3, "82": 2, "83": 2, "84": 2,
  "85": 8, "86": 3, "87": 3, "88": 3, "89": 3,
};

type Counts = Record<string, number>;
type Listing = { qty: number; rm: string };
type Inv = {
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

async function load(id: number): Promise<Inv> {
  const u = await prisma.user.findUnique({ where: { telegramId: id } });
  return ((u?.inventory as Inv) ?? {}) as Inv;
}

async function save(id: number, inv: Inv) {
  await prisma.user.update({
    where: { telegramId: id },
    data: { inventory: inv as any },
  });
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
    return `📦 Stock saved (${Object.keys(inv.stock).length} items)`;
  }
  if (text.includes("Your deals (") && text.includes("/rm_")) {
    const inv = await load(id);
    inv.exchange = parseExchange(text);
    await save(id, inv);
    return `⚖️ Exchange saved (${Object.keys(inv.exchange).length} listings, treated as cancelled)`;
  }
  const tMatch = text.match(/^(.+) offers now:[\s\S]*\/wtb_(\w+?)(?:_|\s|$)/);
  if (tMatch) {
    const inv = await load(id);
    inv.codes = { ...inv.codes, [key(tMatch[1])]: tMatch[2] };
    await save(id, inv);
    return `Code saved: ${tMatch[1]} = ${tMatch[2]}`;
  }
  // Alchemy list: every non-empty line is "Name (n)"
  const lines = text.split("\n").filter((l) => l.trim());
  if (lines.length > 0 && lines.every((l) => /^.+ \(\d+\)\s*$/.test(l))) {
    const inv = await load(id);
    inv.alchemy = parseCounts(text);
    await save(id, inv);
    return `⚗️ Alchemy saved (${Object.keys(inv.alchemy).length} items)`;
  }
  const offer = text.match(/local trader offered you a deal[\s\S]*?carry (\d+)/);
  if (offer) return suggest(await load(id), Number(offer[1]));
  return null;
}

function suggest(inv: Inv, cap: number): string {
  if (!inv.stock && !inv.alchemy && !inv.exchange) {
    return "Trader! Forward your /stock, ⚗️Alchemy and /exchange first so I can pick items.";
  }
  // Combine inventory, assuming exchange listings get cancelled
  const total: Counts = {};
  const add = (c?: Counts) => {
    for (const [k, v] of Object.entries(c ?? {})) total[k] = (total[k] ?? 0) + v;
  };
  add(inv.stock);
  add(inv.alchemy);
  for (const [k, l] of Object.entries(inv.exchange ?? {})) {
    total[k] = (total[k] ?? 0) + l.qty;
  }
  const codeOf = (k: string) => inv.codes?.[k] ?? ITEM_CODES[k];
  const items = Object.entries(total)
    .filter(([k, v]) => v > 0 && codeOf(k))
    .sort((a, b) => b[1] - a[1]);
  if (items.length === 0) return `Trader (cap ${cap}): no sellable items known.`;

  // Most items that fit: min(qty, cap / weight)
  const fit = (k: string, v: number) =>
    Math.min(v, Math.floor(cap / (WEIGHTS[codeOf(k)!] ?? 1)));
  items.sort((a, b) => fit(b[0], b[1]) - fit(a[0], a[1]));
  const [name, qty] = items[0];
  const sell = fit(name, qty);
  const listing = inv.exchange?.[name];
  const out = [`🐫 Trader cap ${cap} → sell ${name} ×${sell}`];
  if (listing) out.push(`1. Cancel listing: ${listing.rm}`);
  out.push(`${listing ? "2. " : ""}/sc_${codeOf(name)}_${sell}`);
  const used = sell * (WEIGHTS[codeOf(name)!] ?? 1);
  if (used < cap) out.push(`(${cap - used} capacity unused)`);
  const alt = items.slice(1, 4).map(([k, v]) => `${k} ${v}`).join(", ");
  if (alt) out.push(`Next: ${alt}`);
  return out.join("\n");
}
