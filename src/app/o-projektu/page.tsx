import type { Metadata } from "next";

import { SITE_URL } from "@/lib/config";

const MCP_URL = `${SITE_URL}/mcp`;

export const metadata: Metadata = {
  title: "O projektu",
  description: "Jak vznikají data aplikace Obědy Olomouc: OpenStreetMap, menicka.cz a hodnocení strávníků. MCP server pro AI agenty.",
  alternates: { canonical: "/o-projektu" },
};

export default function About() {
  return (
    <article className="mx-auto my-6 max-w-2xl space-y-4 bg-sheet px-5 py-8 text-[1.05rem] leading-relaxed shadow-[0_1px_2px_rgb(0_0_0/0.12),0_6px_24px_rgb(0_0_0/0.06)] md:px-10">
      <h1 className="font-sign text-5xl font-bold leading-none">O projektu</h1>
      <p>
        Obědy Olomouc je semestrální projekt předmětu KGI/ACART na Univerzitě Palackého. Autoři: Mikeska, Hrbáček,
        Koutník, Tobola, Lípová. Zdrojový kód je na GitHubu:{" "}
        <a className="underline hover:text-route" href="https://github.com/MetrPikeska/obedy-olomouc">
          MetrPikeska/obedy-olomouc
        </a>
        .
      </p>
      <h2 className="!mt-8 border-t-2 border-ink pt-3 font-sign text-2xl font-bold">Odkud jsou data</h2>
      <ul className="list-[square] marker:text-route space-y-1 pl-5">
        <li>
          Podniky (restaurace, kavárny, bistra, hospody v hranicích obce Olomouc) pocházejí z OpenStreetMap,
          © přispěvatelé OSM, licence ODbL.
        </li>
        <li>Polední menu se jednou denně přebírá z veřejného výpisu menicka.cz a páruje se na podniky z OSM.</li>
        <li>Hodnocení a fotky jídel přidávají uživatelé bez registrace, přes anonymní účet v prohlížeči.</li>
        <li>
          Podnik bez menu na menicka.cz může kdokoli doplnit fotkou tabule. Text z fotky přečte Gemini a člověk ho
          před uložením zkontroluje.
        </li>
        <li>Štítky jídel (maso, bez masa, ryba…) přiřazuje Gemini, u jídel bez štítku rozhoduje název.</li>
        <li>Dosah 5, 10 a 15 minut pěšky počítá openrouteservice, bez něj odhad vzdušnou čarou.</li>
      </ul>
      <h2 id="ai-agenti" className="!mt-8 border-t-2 border-ink pt-3 font-sign text-2xl font-bold">
        Pro AI agenty
      </h2>
      <p>
        Dnešní menu se dají číst i přes vlastního AI asistenta. Aplikace má MCP server, stačí ho přidat jako
        konektor a ptát se česky: „Kam dnes na oběd do 10 minut od Horního náměstí, pod 160 Kč, bez masa?“
      </p>
      <pre className="overflow-x-auto bg-board px-4 py-3 font-mono text-[0.9rem] text-[#f3f1ea]">{MCP_URL}</pre>
      <ul className="list-[square] marker:text-route space-y-1 pl-5">
        <li>
          <strong>Claude</strong> (web i aplikace): Nastavení → Konektory → Přidat vlastní konektor, vložit adresu výše.
        </li>
        <li>
          <strong>ChatGPT</strong>: v nastavení aplikací a konektorů zapnout vývojářský režim a vytvořit konektor s
          adresou výše, bez přihlášení.
        </li>
        <li>
          <strong>Claude Code</strong>:{" "}
          <code className="break-all bg-frame px-1 font-mono text-[0.85em]">claude mcp add --transport http obedy {MCP_URL}</code>
        </li>
        <li>
          <strong>Cursor</strong> a další klienti s HTTP transportem: do <code className="font-mono text-[0.85em]">mcp.json</code>{" "}
          přidat <code className="break-all bg-frame px-1 font-mono text-[0.85em]">{`"obedy": { "url": "${MCP_URL}" }`}</code>
        </li>
      </ul>
      <p>
        Server umí tři věci: najít jídla podle docházky, ceny a druhu (<code className="font-mono text-[0.85em]">find_lunch</code>),
        vypsat podniky s dnešním menu (<code className="font-mono text-[0.85em]">list_restaurants_today</code>) a ukázat detail
        podniku s menu a recenzemi (<code className="font-mono text-[0.85em]">get_restaurant</code>). Je jen pro čtení, hodnotit
        jde dál jen tady na webu. Jedna IP adresa smí poslat 60 dotazů za minutu.
      </p>
      <h2 className="!mt-8 border-t-2 border-ink pt-3 font-sign text-2xl font-bold">Co přijde</h2>
      <ul className="list-[square] marker:text-route space-y-1 pl-5">
        <li>Doporučení podle tvých hodnocení a polohy.</li>
        <li>Pěší síť z OpenStreetMap místo vzdušné čáry, aby výpočet znal řeku a trať.</li>
      </ul>
    </article>
  );
}
