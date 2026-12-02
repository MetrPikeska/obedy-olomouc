/**
 * Taste quiz: dish kinds guessed from dish names (keyword rules on the
 * unaccented, lowercased name) and the user's daily preferences.
 * A heuristic, shown to users as "podle názvu jídla".
 */

export type Kind = "maso" | "kure" | "ryba" | "vege" | "testoviny" | "asie" | "burger" | "sladke" | "polevka";

export const KINDS: { id: Kind; label: string }[] = [
  { id: "maso", label: "Maso" },
  { id: "kure", label: "Kuře" },
  { id: "ryba", label: "Ryba" },
  { id: "vege", label: "Bez masa" },
  { id: "testoviny", label: "Těstoviny, pizza" },
  { id: "asie", label: "Asie, kari" },
  { id: "burger", label: "Burger, wrap" },
  { id: "sladke", label: "Sladké" },
  { id: "polevka", label: "Jen polévka" },
];

const RULES: [Exclude<Kind, "vege" | "polevka">, RegExp][] = [
  ["kure", /\b(kure|kureci|kurecim|kurecimi|kureciho|drubez\w*|krut\w*|chicken)\b/],
  ["ryba", /\b(ryb\w*|losos\w*|tresk\w*|pstruh\w*|tunak\w*|kapr\w*|krevet\w*|candat\w*|okoun\w*|pangas\w*|sumec\w*|makrel\w*|morsk\w*|kalamar\w*|calamar\w*|chobotn\w*|salmon\w*|mus(le|li)\w*)\b/],
  [
    "maso",
    /\b(vepr\w*|hovez\w*|svickov\w*|gulas\w*|rizek\w*|rizky|kotlet\w*|panenk\w*|krkovic\w*|plec\w*|zebir\w*|pecen\w*|uzen\w*|uzene|klobas\w*|slanin\w*|debrecin\w*|srnc\w*|zverin\w*|kachn\w*|kach\w*|kralik\w*|jehnec\w*|telec\w*|steak\w*|mlet\w*|sekan\w*|karbanat\w*|bolognese|bolonsk\w*|salam\w*|sunk\w*|sunkou|maso\w*|masem|masova|burger\w*|cevap\w*|kebab|gyros|bacon|chorizo|jatr\w*|vrabc\w*|rosten\w*|flamendr\w*|frankfurt\w*|parek|parky|tlacenk\w*|ovar\w*|burt\w*|salsicc\w*|roastbeef|rostbif\w*|pancett\w*|prosciut\w*|sadl\w*|pastik\w*|jelen\w*|husa|husi\w*|carbonar\w*|uhlirsk\w*|tatarak\w*|sunkov\w*|pulled|ribs|kridl\w*|spek\w*)\b/,
  ],
  ["testoviny", /\b(testovin\w*|spaget\w*|spagety|penne|tagliatel\w*|fusill\w*|lasagn\w*|gnocchi|nok\w*|pizz\w*|ravioli|tortellin\w*|carbonar\w*|rizot\w*|halusk\w*)\b/],
  ["asie", /\b(thai\w*|pad|curry|kari|wok|nudle|nudlov\w*|sushi|ramen|pho|bao|teriyak\w*|indick\w*|tikka|masala|biryan\w*|gyoza|kung|asij\w*|sladkokysel\w*|cinsk\w*|dal|tandoori|panang)\b/],
  ["burger", /\b(burger\w*|sendvic\w*|wrap\w*|tortil\w*|quesadil\w*|kebab|gyros|bageta|bagel|hot ?dog|panini)\b/],
  ["sladke", /\b(palacink\w*|livan\w*|ovocn\w* knedl\w*|buchtic\w*|vdolk\w*|sladk\w*|nutell\w*|livance|crepe\w*|kaiserschmarrn|trhanec|zemlov\w*|dukatov\w*|cheesecake|dezert\w*|dort\w*|kolac\w*|strudl\w*|zavin\w*)\b/],
];

const MEATLIKE: Kind[] = ["maso", "kure", "ryba"];

/** Positive evidence of a meatless main. A main with no rule match stays unclassified, not "vege". */
const VEGE = /\b(vege\w*|vegan\w*|bezmas\w*|bez masa|syr|syrem|syrov\w*|smazeny syr|hermelin\w*|nive|niva|tvaruz\w*|romadur\w*|cheddar\w*|eidam\w*|kvetak\w*|salat\w*|tofu|tempeh|seitan|falafel\w*|cocek|cock\w*|fazol\w*|cizrn\w*|zelenin\w*|houb\w*|zampion\w*|hrib\w*|bramborak\w*|bramborov\w* (knedlik|plack)\w*|kuskus\w*|bulgur\w*|quinoa|halloumi|mozzarell\w*|spenat\w*|brokolic\w*|cuket\w*|lilek|lilku|dyn\w*|kedluben\w*|kapust\w*|vejc\w*|vajic\w*|omelet\w*|knedlik\w* s vejci|krupicov\w*|krupic\w*|risotto|rizoto)\b/;

export function norm(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Menu lines that are drinks or promos, not food. */
const NOT_FOOD = /\b(akce|kava|napoj\w*|limonad\w*|podebrad\w*|caj)\b/;

const TAGGABLE = new Set<string>(["maso", "kure", "ryba", "vege", "testoviny", "asie", "burger", "sladke"]);

/** Dish kinds: Gemini tags when the dish has them, keyword rules on the name otherwise. */
export function classify(name: string, category: string, tags?: readonly string[] | null): Set<Kind> {
  const n = norm(name);
  const out = new Set<Kind>();
  if (NOT_FOOD.test(n)) return out;
  if (category === "soup") out.add("polevka");
  const known = (tags ?? []).filter((t) => TAGGABLE.has(t)) as Kind[];
  if (known.length) {
    known.forEach((k) => out.add(k));
    return out;
  }
  for (const [k, re] of RULES) if (re.test(n)) out.add(k);
  if (category !== "soup" && !MEATLIKE.some((k) => out.has(k)) && VEGE.test(n)) out.add("vege");
  return out;
}

/** Cheaper mains are side salads, drinks or add-ons, not a lunch. */
export const MIN_MAIN_PRICE = 70;

export type TastePrefs = {
  day: string; // YYYY-MM-DD the quiz was answered or skipped
  kinds: Kind[]; // empty = anything
  maxMin: number | null;
  maxPrice: number | null;
  preferRated: boolean;
  skipped: boolean;
};

export const DEFAULT_PREFS: Omit<TastePrefs, "day"> = {
  kinds: [],
  maxMin: 10,
  maxPrice: null,
  preferRated: true,
  skipped: false,
};

export function prefsSummary(p: TastePrefs) {
  const parts = [
    p.kinds.length ? p.kinds.map((k) => KINDS.find((x) => x.id === k)!.label.toLowerCase()).join(", ") : "cokoli",
    p.maxPrice ? `do ${p.maxPrice} Kč` : null,
    p.maxMin ? `do ${p.maxMin} min pěšky` : null,
  ];
  return parts.filter(Boolean).join(" · ");
}
