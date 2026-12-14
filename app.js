const $ = (id) => document.getElementById(id);
const out = $("out");
let catalog = { rdl: [] };
let news = null;          // parsed newsletter currently selected
// Each table sorts on its own: table id -> { key, desc }. "main"/"more" are the
// Division view's tables; the comparison tables have their own ids.
const sorts = {};
const resetViewSorts = () => { delete sorts.main; delete sorts.more; };
// Every table has Collapse in its top-left cell: it shrinks that table to its top row (and
// Expand brings it back). Keyed by table; a new pick (dropdowns, Search, Reset) expands them all.
const collapsed = new Set();
function collapseButton(key) {
  const b = el("button", { type: "button", className: "collapse" }, collapsed.has(key) ? "Expand" : "Collapse");
  b.onclick = () => { if (!collapsed.delete(key)) collapsed.add(key); render(); };
  return b;
}
const NAME = "__name";   // sort key for the Player/Team column (alphabetical)

// ---- column groups -------------------------------------------------------
const wl = (w, l) => (r) => (r[w] == null ? "" : `${r[w]}-${r[l]}`);
const pct = (k) => (r) => (r[k] == null ? "---" : (+r[k]).toFixed(3));   // 0.600, like the newsletter
const num = (k, d = 0) => (r) => (r[k] == null ? "" : (+r[k]).toFixed(d));
const GROUPS = {
  singles:  { title: "Singles", box: true, cols: [
    { h: "301", f: wl("s301_w", "s301_l"), k: "s301_w" },
    { h: "Win %", f: pct("s301_pct"), k: "s301_pct" },
    { h: "Cricket", f: wl("scr_w", "scr_l"), k: "scr_w" },
    { h: "Win %", f: pct("scr_pct"), k: "scr_pct" },
    { h: "Record", f: wl("s_w", "s_l"), k: "s_w" },
    { h: "Win %", f: pct("s_pct"), k: "s_pct" } ] },
  doubles:  { title: "Doubles", box: true, cols: [
    { h: "Cricket", f: wl("dcr_w", "dcr_l"), k: "dcr_w" },
    { h: "Win %", f: pct("dcr_pct"), k: "dcr_pct" },
    { h: "501", f: wl("d501_w", "d501_l"), k: "d501_w" },
    { h: "Win %", f: pct("d501_pct"), k: "d501_pct" },
    { h: "Record", f: wl("d_w", "d_l"), k: "d_w" },
    { h: "Win %", f: pct("d_pct"), k: "d_pct" } ] },
  overall:  { title: "Overall", box: true, cols: [
    { h: "Record", f: wl("t_w", "t_l"), k: "t_w" },
    { h: "Win %", f: pct("t_pct"), k: "t_pct" },
    { h: "Matches", f: num("matches"), k: "matches" },
    { h: "Games", f: num("gp"), k: "gp" } ] },
  allstar:  { title: "All-Star", box: true, cols: [
    { h: "Points", f: num("asp", 1), k: "asp" },
    { h: "Avg", f: num("asp_avg", 3), k: "asp_avg" } ] },
  tiebreak: { title: "Tiebreakers", box: true, cols: [
    { h: "W-L", f: wl("tb_w", "tb_l"), k: "tb_w" } ] },
};
// Team rows end with the team's standings (match record and points, from Pg2),
// always shown, as the first group (right after the name). They have no matches-played count.
// Record sorts by win percentage, as the league's standings do (Jerry: 4-3 Down to F above 4-4
// Nein Mark; a bye means teams have played different numbers of matches), ties on standings points.
const winPct = (r) => (r.m_w + r.m_l ? r.m_w / (r.m_w + r.m_l) : -1);
const STANDINGS = { title: "Standings", box: true, cols: [
  { h: "Record", f: wl("m_w", "m_l"), k: "m_w", by: winPct, then: "m_pts" },
  { h: "Points", f: num("m_pts"), k: "m_pts" } ] };
// Team totals start in standings order: best win percentage first, ties on points.
const BY_STANDINGS = { key: "m_w", desc: true };

const el = (tag, attrs = {}, text) => {
  const e = Object.assign(document.createElement(tag), attrs);
  if (text != null) e.textContent = text;
  return e;
};
function fill(select, items, keepValue) {
  const prev = select.value;
  select.replaceChildren(...items.map(([v, t]) => el("option", { value: v }, t)));
  if (keepValue && items.some(([v]) => v === prev)) select.value = prev;
}
// The public site (GitHub Pages, RDL only) has no server: it reads pre-built
// JSON made by build_public.py instead of the API.
const PUBLIC = window.STATS_PUBLIC === true;
function publicURL(url) {
  const u = new URL(url, location.origin);
  if (u.pathname === "/api/catalog") return "data/catalog.json";
  if (u.pathname === "/api/careers") return "data/careers.json";
  if (u.pathname === "/api/rdl") return `data/rdl/${u.searchParams.get("file").replace(/[^A-Za-z0-9._-]/g, "_")}.json`;
  throw new Error("Not available on the public site.");
}
async function getJSON(url) {
  const r = await fetch(PUBLIC ? `${publicURL(url)}?v=${window.STATS_VERSION}` : url);   // this deploy's data, not a cached copy
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
// A phone's home-screen app picks up where it left off instead of reloading, and may
// reuse its cached page for 10 minutes. So on opening or coming back, ask for this
// deploy's version.json; if a newer deploy is out, load it (the ?v= gets past the cache;
// not reloading when the URL already has it stops a loop while the new deploy spreads).
async function reloadIfNewDeploy() {
  if (!PUBLIC || document.visibilityState !== "visible") return;
  try {
    const { v } = await (await fetch(`version.json?t=${Date.now()}`, { cache: "no-store" })).json();
    if (v && v !== window.STATS_VERSION && new URLSearchParams(location.search).get("v") !== v)
      location.replace(`${location.pathname}?v=${v}`);
  } catch { /* offline: keep what's showing */ }
}
document.addEventListener("visibilitychange", reloadIfNewDeploy);
window.addEventListener("pageshow", reloadIfNewDeploy);
function message(text, cls = "empty") { out.replaceChildren(el("p", { className: cls }, text)); }

// ---- table ---------------------------------------------------------------
// Boxed groups: left/right borders on a group's first and last columns.
const edge = (g, c) => (!g.box ? "" : ["bx", c === g.cols[0] && "bl", c === g.cols[g.cols.length - 1] && "br"].filter(Boolean).join(" "));
function statTable(rows, { id, nameHeader, name, total, totalLabel = "Team total", removeFrom, addable, defaultSort, byName, shade }) {
  const teamRows = nameHeader === "Team";
  const shown = [...document.querySelectorAll(".groups input:checked")].map((c) => c.value);
  const groups = [...(teamRows && shown.includes("standings") ? [STANDINGS] : []),   // Standings: team rows only
    ...shown.filter((v) => GROUPS[v]).map((v) => GROUPS[v])
      .map((g) => ({ ...g, cols: g.cols.filter((c) => !teamRows || c.k !== "matches") }))];
  // The default sort only applies while its column is showing (no standings order with Standings off).
  const shownDefault = defaultSort && groups.some((g) => g.cols.some((c) => c.k === defaultSort.key)) ? defaultSort : null;
  const sort = sorts[id] || shownDefault || { key: null, desc: true };
  if (sort.key === NAME) {
    const cmp = byName || (nameHeader === "Player" ? byPlayerId : (a, b) => name(a).localeCompare(name(b)));
    rows = [...rows].sort((a, b) => cmp(a, b) * (sort.desc ? -1 : 1));
  } else if (sort.key) {
    const col = groups.flatMap((g) => g.cols).find((c) => c.k === sort.key);
    const diff = (a, b, k) => (a[k] ?? -1) - (b[k] ?? -1);
    const first = col?.by ? (a, b) => col.by(a) - col.by(b) : (a, b) => diff(a, b, sort.key);   // e.g. Record: win %
    rows = [...rows].sort((a, b) => (first(a, b) || (col?.then ? diff(a, b, col.then) : 0)) * (sort.desc ? -1 : 1));
  }
  const top = el("tr"), sub = el("tr");
  // Every sortable heading shows an arrow: ▼/▲ on the column the table is sorted by, a faint ⇅ on the rest.
  const heading = (text, key) => {
    const th = el("th", {}, text);
    th.append(el("span", { className: sort.key === key ? "arrow" : "arrow idle" }, sort.key !== key ? " ⇅" : sort.desc ? " ▼" : " ▲"));
    return th;
  };
  const corner = el("th", { className: "grp box corner" });   // the name column is boxed too
  corner.append(collapseButton(id));
  top.append(corner);
  const nameTh = Object.assign(heading(nameHeader, NAME), { className: "name bl br",
    title: byName ? "Sort by date" : nameHeader === "Player" ? "Sort by player ID" : "Sort A-Z" });
  nameTh.onclick = () => { sorts[id] = { key: NAME, desc: sort.key === NAME ? !sort.desc : false }; render(); };
  sub.append(nameTh);
  for (const g of groups) {
    top.append(el("th", { className: g.box ? "grp box" : "grp", colSpan: g.cols.length }, g.title));
    for (const c of g.cols) {
      const th = Object.assign(heading(c.h, c.k), { title: "Sort", className: edge(g, c) });
      th.onclick = () => { sorts[id] = { key: c.k, desc: sort.key === c.k ? !sort.desc : true }; render(); };
      sub.append(th);
    }
  }
  const line = (r, label, cls) => {
    const inCmp = addable && r.key != null && (r.kind === "team" ? picked.teams : picked.players).includes(r.key);
    // in the comparison: highlighted green; shade(r): a compared team's tint number (0 = none)
    const tint = shade?.(r);
    const tr = el("tr", { className: [cls, tint && `shade shade-${tint}`, inCmp && "picked"].filter(Boolean).join(" ") });
    const td = el("td", { className: "name bx bl br" });
    // The name sits in a box of its own: on a phone, where it wraps, its second line lines up on the right (style.css).
    const box = td.appendChild(el("div", { className: "namebox" }));
    if (removeFrom) box.append(removeButton(removeFrom, r.key, r.label));   // comparison tables
    else if (addable && r.key != null) box.append(addButton(r.kind === "team" ? picked.teams : picked.players, r.key, r.label));
    box.append(el("span", {}, label));
    tr.append(td);
    for (const g of groups) for (const c of g.cols) tr.append(el("td", { className: edge(g, c) }, c.f(r)));
    return tr;
  };
  const tbody = el("tbody");
  rows.forEach((r) => tbody.append(line(r, name(r))));
  if (total) tbody.append(line(total, totalLabel, "total"));
  const table = el("table", { className: "stats" });
  table.append(el("thead"));
  if (collapsed.has(id)) table.tHead.append(top);   // just the group headings and Expand
  else { table.tHead.append(top, sub); table.append(tbody); }
  const wrap = el("div", { className: "scroll" });
  wrap.append(table);
  return wrap;
}

// + on a row in the Division view puts that team or player straight into the comparison.
// Once it's in, the + turns into a − that takes it back out.
function addButton(list, key, label) {
  const added = list.includes(key);
  const b = el("button", { type: "button", className: added ? "cmp in" : "cmp",
    title: added ? "Remove from comparison" : "Add to comparison" }, added ? "−" : "+");
  b.setAttribute("aria-label", `${added ? "Remove" : "Add"} ${label} ${added ? "from" : "to"} comparison`);
  b.onclick = () => { toggle(list, key); render(); };
  return b;
}
const toggle = (list, key) => (list.includes(key) ? list.splice(list.indexOf(key), 1) : list.push(key));
// × on a comparison row takes that team or player out of the comparison.
function removeButton(list, key, label) {
  const b = el("button", { type: "button", className: "cmp", title: "Remove from comparison" }, "×");
  b.setAttribute("aria-label", `Remove ${label} from comparison`);
  b.onclick = () => { list.splice(list.indexOf(key), 1); render(); };
  return b;
}

// ---- RDL mode ------------------------------------------------------------
// Division "" = All divisions (the whole league).
const teamsOf = () => (!news ? [] : $("division").value ? news.divisions[$("division").value] || [] : allTeams());
const playerKey = (t, p) => `${t.code}:${p.number}`;   // numbers repeat across divisions
const playerLabel = (t, p) => `${p.name} (${t.code[0]}${p.number})`;   // "Updyke, Gerald (F74)": the player ID
// Player rows carry the team so the Player column can sort by ID: division, then number (A10 ... F74).
const playerRow = (t, p) => ({ ...p, label: playerLabel(t, p), div: t.code[0], key: p.name, kind: "player" });
const teamRow = (t) => ({ ...t.totals, label: `${t.code} - ${t.name}`, key: t.code, kind: "team" });
const byPlayerId = (a, b) => a.div.localeCompare(b.div) || a.number - b.number;

// ---- saved view: Season, Week, Division and Team, so the page opens where it was left ----
// Saved in this browser when those dropdowns change (a search jumping to another
// division or team doesn't count). The team is saved by name: codes change between seasons. If a newer week has come out since, the page opens on it.
const SAVED = "rdl-stats-view";
const saved = (() => { try { return JSON.parse(localStorage.getItem(SAVED)) || {}; } catch { return {}; } })();
function saveView() {
  Object.assign(saved, { week: $("newsletter").value, division: $("division").value,
    team: allTeams().find((t) => t.code === $("team").value)?.name || "",
    latest: catalog.rdl[catalog.rdl.length - 1]?.file });
  try { localStorage.setItem(SAVED, JSON.stringify(saved)); } catch {}
}
// The saved team's code if it's in the division showing, else "" (All teams).
const homeTeam = () => (saved.team && teamsOf().find((t) => t.name === saved.team)?.code) || "";
// The saved division if this week has it, else the first one.
function homeDivision() {
  const ok = "division" in saved && [...$("division").options].some((o) => o.value === saved.division);
  return ok ? saved.division : $("division").options[1]?.value || "";
}

// Season (from the file name: Sp23, Fa26, ...) then Week. The catalog comes
// in chronological order: weeks list oldest first, seasons newest first.
const seasonOf = (n) => n.season || "Other";
function fillWeeks() {
  const prevWeek = catalog.rdl.find((n) => n.file === $("newsletter").value)?.week;
  const all = catalog.rdl.filter((n) => seasonOf(n) === $("season").value);
  const final = all.find((n) => n.final && /trny/i.test(n.file)) || all.find((n) => n.final);   // one End of season: trny over banq, like graphFiles
  const weeks = all.filter((n) => !n.final || n === final);
  fill($("newsletter"), weeks.map((n) => [n.file,
    n.final ? "Regular Season Results" : n.week != null ? `Week ${n.week}` : n.file]));
  const same = weeks.find((n) => n.week != null && n.week === prevWeek);   // keep the week across seasons
  $("newsletter").value = same ? same.file : weeks[weeks.length - 1]?.file || "";
}

async function loadNewsletter() {
  const prevName = selectedPlayer()?.p.name;   // follow the person by name, not team/number
  news = null;
  if (!$("newsletter").value) return message("No RDL newsletters in the data folder yet.");
  message("Loading…");
  try { news = await getJSON(`/api/rdl?file=${encodeURIComponent($("newsletter").value)}`); }
  catch (e) { return message(e.message, "error"); }
  const divs = Object.keys(news.divisions).sort().map((d) => [d, `${d} Division`]);
  const first = !$("division").options.length;
  fill($("division"), [["", "All divisions"], ...divs], true);
  fillTrophies();
  if (first) $("division").value = homeDivision();
  fillTeams();
  if (first && homeTeam()) { $("team").value = homeTeam(); fillPlayers(); }
  if (prevName) followPlayer(prevName);
}

// The Browse player as {t, p}, or null.
function selectedPlayer() {
  if (!news || !$("player").value) return null;
  const [code, num] = $("player").value.split(":");
  const t = allTeams().find((t) => t.code === code);
  const p = t?.players.find((p) => String(p.number) === num);
  return p ? { t, p } : null;
}
// After a season/week change: select the same person wherever they are now.
// Team codes and numbers change between seasons, so match on the name.
function followPlayer(name) {
  const hit = allTeams().flatMap((t) => t.players.map((p) => ({ t, p }))).find(({ p }) => p.name === name);
  if (hit) return showPlayer(hit.t, hit.p);
  $("team").value = "";
  fillPlayers();
  $("player").value = "none";
  render();
  out.prepend(el("p", { className: "empty" },
    `${name} isn't in ${$("season").value} ${$("newsletter").selectedOptions[0]?.text || ""}.`));
}
function fillTeams() {
  fill($("team"), [["", "All teams"], ...teamsOf().map((t) => [t.code, `${t.code} - ${t.name}`])], true);
  fillPlayers();
}
// Match Results: Opponent (the other teams in the picked team's division) and Match Week (the
// all 14 weeks of the season; one not played yet says so).
function fillResults() {
  const mine = $("team").value;
  const opps = mine ? (news?.divisions[mine[0]] || []).filter((t) => t.code !== mine) : [];
  const weeks = Array.from({ length: 14 }, (_, i) => [String(i + 1), `Week ${i + 1}`]);
  fill($("opponent"), [["", "All"], ...opps.map((t) => [t.code, `${t.code} - ${t.name}`])], true);
  fill($("resweek"), [["", "All"], ...weeks], true);
  $("opponent").disabled = !mine;   // Opponent needs a team; Match Week works for All teams too
}
function fillPlayers() {
  const teams = $("team").value ? teamsOf().filter((t) => t.code === $("team").value) : teamsOf();
  const players = teams.flatMap((t) => t.players.map((p) => ({ div: t.code[0], number: p.number, item: [playerKey(t, p), playerLabel(t, p)] })))
    .sort(byPlayerId).map((p) => p.item);   // by player ID (A10 ... F74), not by name
  const first = !$("player").options.length;
  fill($("player"), [["none", "None"], ["", "All players"], ...players], !first);   // None (no player rows) is the default
  fillResults();
  render();
}

// On Stats, End of season (the trny newsletter): under the heading, for the division picked or
// every one on All, its Regular Season Champions (the bracket's #1 seed) and, once its Final has a
// result (rdl._tournament_results), its Tournament Champions, stacked. Jerry's wording, 2026-12-10.
function championLines() {
  const divs = news?.tournament?.divisions;
  if (!divs) return [];
  const name = (code) => allTeams().find((x) => x.code === code)?.name || code;
  const line = (label, t) => el("p", { className: "champion" }, `${label}: ${t.code} - ${name(t.code)}`);
  return divisionsShown(Object.keys(divs).sort()).flatMap((d) => {
    const b = divs[d];
    const first = [...b.byes, ...b.quarterfinals.flatMap((m) => [m.home, m.away])].find((t) => t.seed === 1);
    return [first && line(`${d} Division Regular Season Champions`, first),
      (b.final.winner || b.champion) && line(`${d} Division Tournament Champions`, b.final.winner || b.champion)].filter(Boolean);
  });
}
function renderStandings() {
  if (!news) return;
  const teams = teamsOf();
  const team = teams.find((t) => t.code === $("team").value);
  const withLabels = (ts) => ts.flatMap((t) => t.players.map((p) => playerRow(t, p)));
  const [code, num] = $("player").value.split(":");
  const owner = num && teams.find((t) => t.code === code);
  const p = owner && owner.players.find((p) => String(p.number) === num);
  const noPlayers = $("player").value === "none";   // Player: None = team rows only
  let view, more = [];   // more = the division's players list, hidden while comparing
  if (p) {
    view = [el("h2", {}, `${p.name} — ${owner.code} - ${owner.name}`),
      statTable(withLabels([{ ...owner, players: [p] }]), { id: "main", nameHeader: "Player", name: (r) => r.label, addable: true })];
  } else if (team && noPlayers) {
    view = [el("h2", {}, `${team.code} - ${team.name}`),
      statTable([teamRow(team)], { id: "main", nameHeader: "Team", name: (r) => r.label, addable: true })];
  } else if (team) {   // its players: the heading carries the team's match record, "F7 - Nein Mark (3-3)"
    const record = wl("m_w", "m_l")(team.totals);
    view = [el("h2", {}, `${team.code} - ${team.name}${record && ` (${record})`}`),
      statTable(withLabels([team]), { id: "main", nameHeader: "Player", name: (r) => r.label, total: teamRow(team), addable: true })];
  } else if (!$("division").value && noPlayers) {
    view = [el("h2", {}, `All divisions — Team totals`),
      statTable(teams.map(teamRow), { id: "main", nameHeader: "Team", name: (r) => r.label, addable: true, defaultSort: BY_STANDINGS })];
  } else if (!$("division").value) {
    const rows = withLabels(teams);
    view = [el("h2", {}, `All divisions — ${rows.length} players`),
      statTable(rows, { id: "main", nameHeader: "Player", name: (r) => r.label, addable: true })];
  } else {
    const players = withLabels(teams);
    view = [el("h2", {}, `${$("division").value} Division — Team totals`),
      statTable(teams.map(teamRow), { id: "main", nameHeader: "Team", name: (r) => r.label, addable: true, defaultSort: BY_STANDINGS })];
    if (!noPlayers) more = [el("h2", {}, `${$("division").value} Division — ${players.length} players`),
      statTable(players, { id: "more", nameHeader: "Player", name: (r) => r.label, addable: true })];
  }
  view.splice(1, 0, ...championLines());   // under the heading
  // While comparing: the table being picked from stays put, the comparison goes right below it,
  // and the division's long players list is left out. A team or player picked in the dropdowns
  // that's already in the comparison isn't shown twice.
  const comparison = compareView();
  if (!comparison.length) return out.replaceChildren(...view, ...more);
  const inComparison = p ? picked.players.includes(p.name) : team ? picked.teams.includes(team.code) : false;
  out.replaceChildren(...(inComparison ? [] : [...view, el("hr", { className: "cmp-end" })]), ...comparison);
}

// ---- Trophy darts (Pg3): one category, every division or the one picked ------
// Each division's entry is the lines from the newsletter: the result first, then the
// player(s) and team. Lines split mid-thought are put back together: "Ton-12 (twice! -"
// + "8/19/26 & 9/16/26)", and "Chuck Ginger &" + "Roy Lee Lindsey".
function trophyLines(lines) {
  const out = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    const open = prev && (prev.split("(").length > prev.split(")").length || prev.endsWith("&") || l.startsWith("&"));
    if (open) out[out.length - 1] = `${prev} ${l}`;
    else out.push(l);
  }
  return out;
}
function fillTrophies() {
  const cats = (news?.trophies || []).map((b) => [b.category, b.category]);
  fill($("trophy"), [["*", "All"], ...cats], true);   // All = every category
}
// rows: [[first column, lines]]; lines[0] is the result, the rest the player(s) and team.
function trophyTable(title, firstHeader, rows, key) {
  return boxTable(title, [firstHeader, "Result", "Player and team"], rows.map(([first, lines]) => {
    const [result = "", ...who] = trophyLines(lines);
    return [first, /^\(none reported\)$/i.test(result) ? "None reported" : result, who.join("\n")];
  }), { lines: [0, 2], key });
}
// One category: every division (or the one picked). All: with a division, every
// category in one table; with All divisions, a table per category.
function trophyView(blocks) {
  const div = $("division").value;
  const where = div ? `${div} Division` : "All divisions";
  if (blocks.length > 1 && div) {
    return [el("h2", {}, `Trophy darts — ${where}`),
      trophyTable(`${div} Division`, "Category", blocks.map((b) => [b.category.replace("High Out - ", "High Out -\n"), b.divisions[div] || []]), `trophy:${div}`)];   // two lines: "High Out -" / "301/501/1001"
  }
  return [el("h2", {}, `Trophy darts — ${blocks.length > 1 ? "all categories, " : ""}${where}`),
    ...blocks.map((b) => trophyTable(b.category, "Division",
      Object.keys(b.divisions).filter((d) => !div || d === div).map((d) => [`${d} Division`, b.divisions[d]])))];
}

function trophyPage() {
  const blocks = $("trophy").value === "*" ? news.trophies || []
    : (news.trophies || []).filter((b) => b.category === $("trophy").value);
  return blocks.length ? trophyView(blocks) : [el("p", { className: "empty" }, "No trophy darts in this newsletter.")];
}

// ---- Leader boards (Pg6-9), Hot Darts (Pg3), Predictions (Pg5) -----------------
// A table drawn like the Standings tables: the top row is Collapse (over the frozen columns)
// and the title (over the rest); then two boxes, the first `split` columns (the names) and
// the rest. numeric: right-aligned columns; lines: columns that keep their line breaks;
// freeze: how many columns on the left stay put while the rest scroll sideways (1 or 2);
// key: which table this is, for Collapse.
function boxTable(title, headers, rows, { split = 1, numeric = [], lines = [], freeze = 1, key = title } = {}) {
  const n = headers.length;
  const cls = (i) => [numeric.includes(i) ? "" : "name", lines.includes(i) && "lines", "bx",
    i < freeze && `frz frz${i}`, freeze === 2 && i === 0 && "rank",
    (i === 0 || i === split) && "bl", (i === split - 1 || i === n - 1) && "br"].filter(Boolean).join(" ");
  const top = el("tr"), sub = el("tr");
  const corner = el("th", { className: "grp box corner frz frz0", colSpan: freeze });
  corner.append(collapseButton(key));
  top.append(corner, el("th", { className: "grp box", colSpan: n - freeze }, title));
  headers.forEach((h, i) => sub.append(el("th", { className: cls(i) }, h)));
  const tbody = el("tbody");
  for (const r of rows) {
    const tr = el("tr");
    r.forEach((v, i) => { const td = el("td", { className: cls(i) }); td.append(v); tr.append(td); });   // text or a link
    tbody.append(tr);
  }
  const table = el("table", { className: "stats plain" });
  table.append(el("thead"));
  if (collapsed.has(key)) table.tHead.append(top);
  else { table.tHead.append(top, sub); table.append(tbody); }
  const wrap = el("div", { className: "scroll" });
  wrap.append(table);
  return wrap;
}
const divisionsShown = (divs) => divs.filter((d) => !$("division").value || d === $("division").value).sort();
const where = () => ($("division").value ? `${$("division").value} Division` : "All divisions");

// Leader boards: the newsletter's three lists, shown together for each division: rank
// (blank = tied with the one above), player, team, and its three numbers. Win % and
// averages to 3 places, like everywhere else. (The end-of-season Doubles list is left out.)
// Category (next to Division) picks one list, or All.
const LEADER_BOARDS = [["Singles", "Singles Win Percentage"], ["Singles + Doubles", "Singles + Doubles Win Percentage"],
  ["All-Star", "All-Star Point Average (ASP)"]];
function leadersView() {
  const boards = LEADER_BOARDS.filter(([key]) => $("board").value === "*" || key === $("board").value)
    .map(([key, title]) => ({ ...(news.leaders || []).find((x) => x.board === key), title }))
    .filter((b) => b.divisions);
  if (!boards.length) return [el("p", { className: "empty" }, "No leader boards in this newsletter.")];
  const fmt = (v, col) => (typeof v === "number" && /%|Ave/.test(col) ? v.toFixed(3) : v ?? "");
  const table = (b, d) => {
    let prev;
    const rows = (b.divisions[d] || []).map((r) => {
      const rank = r.rank === prev ? "" : r.rank ?? "";
      prev = r.rank;
      return [String(rank), r.name, r.team.replace(/^([A-H]\d+)\/\s*/, "$1 - "), ...r.stats.map((v, i) => String(fmt(v, b.columns[i])))];
    });
    return boxTable(b.title, ["#", "Player", "Team", ...b.columns], rows, { split: 3, numeric: [0, 3, 4, 5], freeze: 2, key: `leaders:${d}:${b.title}` });
  };
  const divs = divisionsShown([...new Set(boards.flatMap((b) => Object.keys(b.divisions)))]);
  return [el("h2", {}, `Leader boards — ${where()} ${boards[0].note}`.trim()),
    ...divs.flatMap((d) => {
      const row = el("div", { className: "boards" });   // side by side when there's room
      row.append(...boards.map((b) => table(b, d)));
      return [el("h3", {}, `${d} Division`), row];
    })];
}

// Hot Darts: each division's list in the newsletter's order.
function hotView() {
  const hot = news.hot_darts || [];
  if (!hot.length) return [el("p", { className: "empty" }, "No Hot Darts in this newsletter.")];
  return [el("h2", {}, `Hot Darts — ${where()}`),
    ...divisionsShown([...new Set(hot.map((h) => h.division))]).map((d) =>
      boxTable(`${d} Division`, ["Player", "Team", "Hot dart"],
        hot.filter((h) => h.division === d).map((h) => [h.name, h.team, h.dart]), { split: 2, key: `hot:${d}` }))];
}

// Perfect Throws (Fa26 and later): the newsletter's Pg3 list under the trophy darts, a table per category (9-Marks,
// Ton-80s, 6-Bulls, ...) in the order the TONs prints them, each entry as it prints (player, team, date(s)).
const perfectSeason = () => {
  const m = /^(Sp|Fa)(\d\d)/.exec($("season").value);
  return !!m && (+m[2] >= 90 ? 1900 : 2000) + +m[2] + (m[1] === "Fa" ? 0.5 : 0) >= 2026.5;
};
function perfectView() {
  if (!perfectSeason()) return [el("p", { className: "empty" }, "Perfect Throws starts with Fa26.")];
  const cats = news.perfect || [];
  if (!cats.length) return [el("p", { className: "empty" }, "No Perfect Throws in this newsletter.")];
  const all = !$("division").value;
  const shown = cats.map((c) => ({ ...c, entries: c.entries.filter((e) => all || e.division === $("division").value) })).filter((c) => c.entries.length);
  if (!shown.length) return [el("h2", {}, `Perfect Throws — ${where()}`), el("p", { className: "empty" }, `No Perfect Throws for ${where()} in this newsletter.`)];
  return [el("h2", {}, `Perfect Throws — ${where()}`),
    ...shown.map((c) => boxTable(c.category, [...(all ? ["Div"] : []), "Player", "Team", "Date(s)"],
      c.entries.map((e) => [...(all ? [e.division || ""] : []), e.name, e.team, e.dates]), { split: all ? 3 : 2, key: `perfect:${c.category}` }))];
}

// Schedule: who plays whom in the week picked in Week (next to Division; 1-14). It comes from
// the season's grid in its Week 2 newsletter, or else that week's own newsletter (Pg5
// "THIS WEEK'S MATCHES"). Each location links to the bar's address on a map (mapURL).
const loaded = {};   // newsletter file -> its JSON (a promise), for the schedule's other weeks
const fetchNews = (file) => (loaded[file] ??= getJSON(`/api/rdl?file=${encodeURIComponent(file)}`));
const seasonFiles = () => catalog.rdl.filter((n) => seasonOf(n) === $("season").value);
let schedFor = null;   // the newsletter the Week dropdown was last set from
async function scheduleView() {
  const grid = await (async () => {
    const wk2 = seasonFiles().find((n) => n.week === 2);
    return wk2 ? (await fetchNews(wk2.file)).season_schedule || [] : [];
  })();
  // The tournament (weeks 15-17 in the dropdown's values only): the trny newsletter's bracket.
  const trny = seasonFiles().find((n) => n.final && /trny/i.test(n.file));
  const tour = trny ? (await fetchNews(trny.file)).tournament : null;
  if (schedFor !== $("newsletter").value) {   // a new week picked up top: open its schedule
    schedFor = $("newsletter").value;
    const n = catalog.rdl.find((x) => x.file === schedFor);
    fill($("schedweek"), [...Array.from({ length: 14 }, (_, i) => {
      const g = grid.find((w) => w.week === i + 1);
      return [String(i + 1), g?.date ? `Week ${i + 1} (${shortDate(g.date)})` : `Week ${i + 1}`];
    }), ...(tour?.rounds || []).map((r, i) => [String(15 + i), `Tournament ${r.name}${r.date ? ` (${shortDate(r.date)})` : ""}`])]);
    $("schedweek").value = String(n?.final ? (tour ? 15 : 14) : n?.week || 1);   // End of season opens on the Quarterfinals
  }
  const week = +$("schedweek").value;
  if (week > 14) return tour ? tournamentView(tour, week - 15) : [el("p", { className: "empty" }, "No tournament bracket in this season's newsletters.")];
  let s = grid.find((w) => w.week === week);
  if (!s) {   // no grid: that week's own newsletter, if there is one
    const n = seasonFiles().find((x) => x.week === week);
    const own = n && (await fetchNews(n.file)).schedule;
    if (own) s = { week, divisions: own.divisions };
  }
  if (s && Object.values(s.divisions).some((e) => e.matches.some((m) => m.unclear))) {
    // the grid couldn't say who's home (Fa26 week 14, H7/H8): that week's own page 5 does, once it's out
    const n = seasonFiles().find((x) => x.week === week);
    const own = n && (await fetchNews(n.file)).schedule;
    const pair = (m) => [m.home, m.away].sort().join();
    if (own) s = { ...s, divisions: Object.fromEntries(Object.entries(s.divisions).map(([d, e]) => [d, { ...e,
      matches: e.matches.map((m) => (m.unclear && own.divisions[d]?.matches.find((o) => pair(o) === pair(m))) || m) }])) };
  }
  if (!s) return [el("p", { className: "empty" }, `No schedule for week ${week} in this season's newsletters.`)];
  const label = (code) => {
    const t = allTeams().find((x) => x.code === code);
    return t ? `${t.code} - ${t.name}` : code;   // a name that didn't match stays as printed
  };
  return [el("h2", {}, `Schedule — Week ${week}${s.date ? ` (${shortDate(s.date)})` : ""} — ${where()}`),
    ...divisionsShown(Object.keys(s.divisions)).map((d) => {
      const e = s.divisions[d];
      const rows = [...e.matches.map((m) => [label(m.home), label(m.away),
          m.unclear ? "Home team unclear in the newsletter" : locationCell(m.where)]),
        ...e.byes.map((b) => ["Bye", label(b), ""])];
      return boxTable(`${d} Division`, ["Home", "Away", "Location"], rows, { split: 2, key: `schedule:${d}` });
    })];
}
// One tournament round from the trny newsletter's bracket (rdl._tournament), with the results
// from the bracket PDFs in TONs (rdl._tournament_results). Quarterfinals: Home is the higher seed
// ("officially the home team"), in every round once both sides are known. Semifinals and Finals:
// a side not decided yet lists the teams it can still be (bracket order then). Seeds in parentheses. A Winner column (with the score as printed) once a match
// in the round has a result.
function tournamentView(tour, i) {
  const round = tour.rounds[i];
  const name = (code) => allTeams().find((x) => x.code === code)?.name || code;
  const team = (t) => `(${t.seed}) ${t.code} - ${name(t.code)}`;
  const side = (x) => (x.code ? team(x) : ["Winner of:", ...[...x.from].sort((a, b) => a.seed - b.seed).map((t) => `(${t.seed}) ${name(t.code)}`)].join("\n"));
  let star = false;
  const at = (w) => { star ||= /\*/.test(w || ""); return w ? locationCell(w) : ""; };
  const matchesOf = (b) => (i === 0 ? b.quarterfinals : i === 1 ? b.semifinals : [b.final]);
  const won = Object.values(tour.divisions).some((b) => matchesOf(b).some((m) => m.winner));
  const result = (m) => (m.winner ? `${team(m.winner)}${m.score ? `, ${m.score}` : ""}` : "");
  const tables = divisionsShown(Object.keys(tour.divisions).sort()).map((d) => {
    const b = tour.divisions[d];
    const rows = i === 0 ? [...b.quarterfinals.map((m) => [team(m.home), team(m.away), at(m.where), result(m)]),
        ...b.byes.map((t) => ["Bye", team(t), "", ""])]
      : matchesOf(b).map((m) => {
        const [h, a] = m.sides.every((x) => x.code) ? [...m.sides].sort((x, y) => x.seed - y.seed) : m.sides;
        return [side(h), side(a), at(m.where), result(m)];
      });
    const head = ["Home", "Away", "Location", ...(won ? ["Winner"] : [])];
    return boxTable(`${d} Division`, head, won ? rows : rows.map((r) => r.slice(0, 3)),
      { split: 2, lines: [0, 1], key: `schedule:${d}` });
  });
  const notes = ["Home is the higher seed. Seeds are in parentheses.",
    star && "* A third board may be available; the captains may agree to use it."].filter(Boolean);
  return [el("h2", {}, `Schedule — Tournament ${round.name}${round.date ? ` (${shortDate(round.date)})` : ""} — ${where()}`),
    ...tables, ...notes.map((t) => el("p", { className: "empty" }, t))];
}
const shortDate = (iso) => new Date(`${iso}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

// A location as printed ("Upper Deck 13+15"), with the bar's address under it as a map
// link, ONLY for the locations Jerry approved for that season (PLACES). Anything else (a past
// season, a new or misspelled location) stays plain text: a wrong link costs credibility, so
// nothing is guessed. To add a season or a bar, get Jerry's OK on the exact location and address.
// Keys: the location as printed in the season's schedule grid, lowercase, board numbers dropped.
const PLACES = {
  Fa26: {   // approved 2026-10-05; addresses from the Sp26 banquet "WHERE WE PLAY" list unless noted
    "american legion fv": ["American Legion Fuquay-Varina", "6400 Johnson Pond Road, Fuquay-Varina"],
    "backstage pub": ["Backstage Pub", "401 Ashville Avenue, Cary"],
    "benny's billiards": ["Benny's Billiards", "932 NE Maynard Road, Cary"],
    "brass tap": ["Brass Tap & Billiards", "3316 Capital Boulevard, Raleigh"],
    "break time billiards": ["Break Time Billiards", "6442 Tryon Road, Cary"],
    "buffalo bros. capital blvd.": ["Buffalo Brothers - Capital Blvd", "3111 Capital Blvd, Raleigh"],
    "cleveland dh garner": ["Cleveland Draft House - Garner", "6101 NC Highway 42 West, Garner"],
    "d's bottle shop": ["D's Bottle Shop", "13200 Falls of Neuse Rd, Suite 115, Raleigh"],
    "dugout tavern": ["Dugout Tavern", "1413 Kelly Road, Apex"],
    "high park": ["High Park Bar & Grille", "625 E. Whitaker Mill Road, Raleigh"],
    "hot shots": ["Hot Shots Billiards & Pub", "107 Edinburgh South Drive, Cary"],
    "lonerider wake forest": ["Lonerider Wake Forest", "1839 South Main Street, Suite 600, Wake Forest"],
    "mac's tavern": ["Mac's Tavern", "1014 Ryan Road, Cary"],
    "mackey's pub": ["Mackey's Pub", "2101 South Main Street, Wake Forest"],
    "main street taps": ["Main Street Taps", "Holly Springs"],   // Jerry: Two Time's bar; no street known
    "main street tavern": ["Main Street Tavern", "411 South Main Street, Rolesville"],
    "mulligans arcade": ["Mulligans Arcade and Tavern", "176 Bratton Drive, Garner"],
    "natural science": ["Natural Science", "2409 Crabtree Boulevard, Raleigh"],
    "pickled onion #2": ["The Pickled Onion #2", "8511 Cantilever Way, Raleigh"],
    "rally point sport grill": ["Rally Point Sport Grill", "1837 N. Harrison Ave., Cary"],
    "scooters": ["Scooters Bar & Grill", "1911 Sego Ct, Raleigh, NC 27616"],   // Jerry
    "sharky's place": ["Sharky's Place", "5800 Duraleigh Road, Raleigh"],
    "snooker's": ["Snooker's", "3520 Wade Avenue, Raleigh"],
    "taproom knightdate": ["The Taproom - Knightdale", "861 Old Knight Rd, Suite 104, Knightdale"],   // sic
    "the flying saucer": ["The Flying Saucer", "328 West Morgan Street, Raleigh"],
    "upper deck": ["The Upper Deck", "329 N. Harrison Avenue, Cary"],
    // the tournament bracket's spellings (trny Pg6) of bars above; Jerry OK'd 2026-11-17
    "american legion-fv": ["American Legion Fuquay-Varina", "6400 Johnson Pond Road, Fuquay-Varina"],
    "cleveland dh - garner": ["Cleveland Draft House - Garner", "6101 NC Highway 42 West, Garner"],
    "lonerider": ["Lonerider Wake Forest", "1839 South Main Street, Suite 600, Wake Forest"],
    "rally point": ["Rally Point Sport Grill", "1837 N. Harrison Ave., Cary"],
    "taproom - knightdale": ["The Taproom - Knightdale", "861 Old Knight Rd, Suite 104, Knightdale"],
  },
};
const placeKey = (where) => where.replace(/\*/g, "").toLowerCase().replace(/\d+\s*[+&]\s*\d+/g, " ").replace(/\s+/g, " ").trim();
// A map link that isn't tied to one company: an iPhone/iPad gets Apple Maps (its own app), an
// Android phone a geo: link (Android asks which map app: Google Maps, Waze, Organic Maps...),
// and anything else (a computer) OpenStreetMap in the browser. OpenStreetMap's search finds the
// street address but not "bar name, address", so it gets the address only, tidied the way its
// search needs (checked 2026-11-17): no "Suite 115", "NC Highway 42 West" as "NC 42", and the state.
function mapURL(name, address) {
  const nc = /\bNC\b/.test(address) ? "" : ", NC";
  const q = encodeURIComponent(`${name}, ${address}${nc}`), ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return `https://maps.apple.com/?q=${q}`;
  if (/Android/i.test(ua)) return `geo:0,0?q=${q}`;
  const osm = address.replace(/,\s*Suite [^,]+/i, "").replace(/\bNC Highway (\d+)(?: (?:North|South|East|West))?/i, "NC $1");
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(osm + (/,\s*NC\b/.test(osm) ? "" : ", NC"))}`;
}
function locationCell(where) {
  const hit = PLACES[$("season").value]?.[placeKey(where)];
  if (!hit) return where;
  const [name, address] = hit;
  const href = mapURL(name, address);
  const a = el("a", href.startsWith("http") ? { href, target: "_blank", rel: "noopener" } : { href }, address);
  const cell = document.createDocumentFragment();
  cell.append(where, el("br"), a);
  return cell;
}

// Predictions, split by division: each division's match write-ups ("Match #2:  (F Div.) ...")
// and its picks for the rest of the week ("F Division: Two Time 14, ..."), labels in bold.
// The opening remarks aren't about one division, so they're left out.
function predictionsView() {
  const ps = news.predictions || [];
  if (!ps.length) return [el("p", { className: "empty" }, "No predictions in this newsletter.")];
  const para = (t, label) => {
    const m = t.match(/^((?:Match(?:es)?\b[^:]*|[A-H] Division):)\s*(.*)$/);
    const p = el("p", { className: "prediction" });
    if (label) p.append(el("b", {}, label), ` ${m ? m[2] : t}`);
    else if (m) p.append(el("b", {}, m[1]), ` ${m[2]}`);
    else p.textContent = t;
    return p;
  };
  const divOf = (t) => t.match(/\(([A-H]) Div[^)]*\)/)?.[1] || t.match(/^([A-H]) Division:/)?.[1];
  const divs = divisionsShown([...new Set(ps.map(divOf).filter(Boolean))]);
  return [el("h2", {}, `Predictions for the week — ${where()}`),
    ...divs.flatMap((d) => [el("h3", {}, `${d} Division`),
      ...ps.filter((t) => divOf(t) === d).map((t) => (/^[A-H] Division:/.test(t) ? para(t, "Other matches:") : para(t)))])];
}

// ---- RDL compare: teams and players added with + -------------------------------
// Search row: Clear takes everything out of the comparison and goes back to the default view.
// (A + on a search result, or on a Division view row, adds one.)
function clearPicked() {
  picked.teams.length = picked.players.length = 0;
  resetView();
}
// ---- Match Results: how a team did, game type by game type --------------------
// The Match Results view: the picked team's matches this season (TONs Week is hidden here), from each newsletter's match results (Pg2, rdl.py _results): home or
// away, and for each game type and the ASPs the team's number against theirs. Opponent and Match
// Week narrow it (each starts on All; picking one resets the other).
const RESULT_GAMES = ["g301", "gscr", "gdcr", "g501"];
async function meetings(teams, oppCode, week, once) {
  const files = seasonFiles();   // the whole season, every newsletter so far
  const codes = new Set(teams.map((t) => t.code));
  const byWeek = new Map();   // "week:team" -> row
  const loaded = await Promise.all(files.map((n) => fetchNews(n.file)));
  for (const w of loaded) {
    for (const m of w.results?.matches || []) {
      for (const mine of [m.away, m.home]) {
        const opp = mine === m.away ? m.home : m.away;
        if ((once && mine !== m.home) || !codes.has(mine.code) || (oppCode && opp.code !== oppCode) || (week && w.results.week !== week)) continue;
        const o = allTeams().find((t) => t.code === opp.code);   // named as the picked week names them
        byWeek.set(`${w.results.week}:${mine.code}`, { week: w.results.week, team: mine.code, home: mine === m.home, mine, opp,
          oppLabel: o ? `${o.code} - ${o.name}` : opp.code, headlines: w.headlines || {} });
      }
    }
  }
  // A bye week has no match to report, but still gets its row (Wk and BYE), for the weeks reported so far (Week 1's
  // has no newsletter of its own, so the schedule says).
  const wk2 = files.find((n) => n.week === 2);
  const sched = wk2 ? (await fetchNews(wk2.file)).season_schedule || [] : [];
  const latest = Math.max(0, ...loaded.map((w) => w.results?.week || 0));
  if (!oppCode) for (const s of sched) {
    if (s.week > latest || (week && s.week !== week)) continue;
    for (const d of Object.values(s.divisions)) for (const code of d.byes) {
      if (!codes.has(code) || byWeek.has(`${s.week}:${code}`)) continue;
      byWeek.set(`${s.week}:${code}`, { week: s.week, team: code, bye: true, mine: {}, opp: {}, oppLabel: "BYE",
        headlines: loaded.find((w) => w.results?.week === s.week)?.headlines || {} });
    }
  }
  return [...byWeek.values()].sort((a, b) => a.week - b.week || a.team.localeCompare(b.team, "en", { numeric: true }));
}
async function resultsPage() {
  const team = teamsOf().find((t) => t.code === $("team").value);   // none: All teams (the Division's, or every division's)
  const opp = teamsOf().find((t) => t.code === $("opponent").value), week = +$("resweek").value || 0;
  const who = team ? `${team.code} - ${team.name}` : $("division").value ? `${$("division").value} Division` : "All divisions";
  const heading = `Match Results — ${team ? who : `All teams, ${who}`}${opp ? ` vs ${opp.code} - ${opp.name}` : ""}${week ? ` — Week ${week}` : ""}`;
  let rows;
  try { rows = await meetings(team ? [team] : teamsOf(), opp?.code || "", week, !team); }   // All teams: each match once, from the home team's side
  catch { return [el("p", { className: "error" }, "Couldn't load this season's results.")]; }
  const name = team ? team.name : "No team";
  if (!rows.length) return [el("h2", {}, heading), el("p", { className: "empty" },
    opp && week ? `${name} didn't play ${opp.name} in week ${week}.`
      : opp ? `${name} hasn't played ${opp.name} yet this season.`
      : week ? `No match reported for ${team ? team.name : "these teams"} in week ${week} (a bye, or not in the newsletters).`
      : "No match results in this season's newsletters yet.")];
  const many = !team;   // every team's matches: a Team column, and no totals (they'd add up different teams)
  const labelOf = (code) => { const t = allTeams().find((x) => x.code === code); return t ? `${t.code} - ${t.name}` : code; };
  const pair = (a, b) => (a == null || b == null ? "" : `${a}-${b}`);
  const sum = (f) => Math.round(rows.reduce((t, r) => t + (typeof f(r) === "number" ? f(r) : 0), 0) * 10) / 10;   // ASPs have halves
  const wl = (r) => (typeof r.mine.score !== "number" || typeof r.opp.score !== "number" ? ""
    : r.mine.score === r.opp.score ? r.mine.g1001 || "" : r.mine.score > r.opp.score ? "W" : "L");   // from the Score (a tie: the 1001 decides); the newsletter has no column for it
  const count = (f, v) => rows.filter((r) => f(r) === v).length;
  const record = (f) => (count(f, "W") + count(f, "L") ? `${count(f, "W")}-${count(f, "L")}` : "");   // wins-losses, blank if none
  const short = (r) => (r.mine.short && r.opp.short ? "Both" : r.mine.short ? "Us" : r.opp.short ? "Them" : "-");
  const g1001 = (r) => (r.mine.forfeit ? "" : r.mine.g1001 || "-");
  const head = (r) => [String(r.week), ...(many ? [labelOf(r.team)] : [])];
  const line = (r) => r.bye ? [...head(r), ...(many ? [] : [""]), "BYE", ...Array(9).fill("")] : [...head(r), ...(many ? [] : [r.home ? "H" : "A"]), ...(opp ? [] : [r.oppLabel]), pair(r.mine.score, r.opp.score), wl(r),
    ...RESULT_GAMES.map((g, i) => (r.mine.forfeit ? (i ? "" : "Forfeit") : pair(r.mine[g], r.opp[g]))),
    g1001(r), pair(r.mine.asp, r.opp.asp), r.mine.forfeit ? "" : short(r)];
  const total = ["", "Total", ...(opp ? [] : [""]), pair(sum((r) => r.mine.score), sum((r) => r.opp.score)), record(wl),
    ...RESULT_GAMES.map((g) => pair(sum((r) => r.mine[g]), sum((r) => r.opp[g]))), record(g1001),
    pair(sum((r) => r.mine.asp), sum((r) => r.opp.asp)), ""];
  const lead = opp ? 3 : 4;   // Wk, [Team,] H/A, [Opponent,] Score, W/L: the first box
  const table = (rs, title, key) => {
    const totals = rs.length > 1 && !many;
    const wrap = boxTable(title, ["Wk", ...(many ? ["Home"] : ["H/A"]), ...(opp ? [] : [many ? "Away" : "Opponent"]), "Score", "W/L", "301", "SCkt", "DCkt", "501", "1001", "ASPs", "Short"],
      totals ? [...rs.map(line), total] : rs.map(line),
      { split: lead + 1, numeric: [lead - 1, lead, lead + 1, lead + 2, lead + 3, lead + 4, lead + 5, lead + 6, lead + 7], freeze: 2, key });
    wrap.querySelector("tbody")?.lastElementChild.classList.toggle("total", totals);   // no body while collapsed
    return wrap;
  };
  // All teams: each week in its own table
  const weeks = many ? [...new Set(rows.map((r) => r.week))] : [];
  const tables = many ? weeks.flatMap((w) => { const rs = rows.filter((r) => r.week === w);   // each with its week's recap under it
    return [table(rs, `${$("season").value} — Week ${w}`, `results-${w}`), ...headlinesFor(rs)]; })
    : [table(rows, $("season").value, "results"), ...headlinesFor(rows)];
  return [el("h2", {}, heading), ...tables];
}
// The newsletter's RDL Headlines (Pg1, rdl.py _headlines) for the weeks shown: the division paragraph of each team shown, and the
// "Leaguewide" one too when Division is All. Same week as the Match Results row (Jerry, 2026-11-03: they recap the same matches).
function headlinesFor(rows) {
  const divOf = (code) => Object.keys(news.divisions).find((d) => news.divisions[d].some((t) => t.code === code));
  const all = !$("division").value;
  const seen = new Set();
  const items = rows.flatMap((r) => {
    const out = [];
    const add = (div, label) => { const k = `${r.week}:${div}`; if (r.headlines[div] && !seen.has(k)) { seen.add(k); out.push([label, r.headlines[div]]); } };
    if (all) add("Leaguewide", `Week ${r.week} — Leaguewide:`);
    add(divOf(r.team), `Week ${r.week} — ${divOf(r.team)} Division:`);
    return out;
  });
  if (!items.length) return [];
  return [el("h3", { className: "recap" }, "Headlines"), ...items.map(([label, text], i) => {
    const p = el("p", { className: i === items.length - 1 ? "prediction recap-end" : "prediction" });
    p.append(el("b", {}, label), ` ${text}`);
    return p;
  })];
}
// Teams are keyed by code, players by name (so they carry across seasons and weeks).
const picked = { teams: [], players: [] };   // keys, in the order added
const allTeams = () => Object.keys(news?.divisions || {}).sort().flatMap((d) => news.divisions[d]);

function compareView() {
  const parts = [];
  const section = (kind, list, found) => {
    const head = el("h2", { className: "cmp-head" }, found.length ? found.map((r) => r.label).join(", ") : `No ${kind}s in this week`);
    const clear = el("button", { type: "button" }, "Clear");
    clear.onclick = () => { list.length = 0; render(); };
    head.append(clear);
    parts.push(head);
    const missing = list.filter((k) => !found.some((r) => r.key === k));
    if (missing.length) {   // added in another week, not in this one
      const chips = el("div", { className: "chips" });
      chips.append(...missing.map((k) => {
        const chip = el("span", { className: "chip missing" }, `${k} (not in this week)`);
        const x = el("button", { type: "button", title: "Remove" }, "×");
        x.onclick = () => { list.splice(list.indexOf(k), 1); render(); };
        chip.append(x);
        return chip;
      }));
      parts.push(chips);
    }
  };
  if (picked.teams.length) {
    const ts = picked.teams.map((k) => allTeams().find((t) => t.code === k)).filter(Boolean);
    section("team", picked.teams, ts.map(teamRow));
    if (ts.length) {
      // All the compared teams' players in one table, so they sort against each other. Each team after
      // the first has its own tint (blue, amber, purple, teal, pink, then round again), on its players
      // and its row in the teams table, so the teams stand apart (Jerry, 2026-10-10)
      const players = ts.flatMap((t) => t.players.map((p) => ({ ...playerRow(t, p), team: t.code })));
      const tintOf = (code) => { const i = ts.findIndex((t) => t.code === code); return i > 0 ? ((i - 1) % 5) + 1 : 0; };
      const names = ts.map((t) => `${t.code} - ${t.name}`);
      const which = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
      // The teams' rows are tinted the same way as their players (Jerry)
      parts.push(statTable(ts.map(teamRow), { id: "cmp-teams", nameHeader: "Team", name: (r) => r.label, removeFrom: picked.teams,
          shade: (r) => tintOf(r.key) }),
        el("h2", {}, `Players on ${which} — ${players.length}`),
        statTable(players, { id: "cmp-team-players", nameHeader: "Player", name: (r) => r.label, addable: true,   // + adds a player too
          shade: (r) => tintOf(r.team) }));
    }
  }
  if (picked.players.length) {
    const all = allTeams().flatMap((t) => t.players.map((p) => playerRow(t, p)));
    const ps = picked.players.map((k) => all.find((r) => r.key === k)).filter(Boolean);
    section("player", picked.players, ps);
    if (ps.length) parts.push(statTable(ps, { id: "cmp-players", nameHeader: "Player", name: (r) => r.label, removeFrom: picked.players }));
  }
  return parts;
}

// ---- Career: every season a player played --------------------------------------
// From each season's final standings (careers.py), back to Sp96. Names the newsletters
// spelled differently over the years (Jerry / Gerald) are one career. One table per player
// picked, a row per season (oldest first) and a Career total; the Show boxes pick the columns.
let careerData = null;      // {seasons, cols, players: [[name, [other names], rows]]}, loaded on first use
const careerPicks = [];     // names (as careers.json lists them), in the order added
const careerOf = (name) => careerData?.players.find((p) => p[0] === name || p[1].includes(name));
async function loadCareers() {
  return (careerData ??= await getJSON("/api/careers"));
}
const SUMS = ["s301_w", "s301_l", "scr_w", "scr_l", "s_w", "s_l", "dcr_w", "dcr_l", "d501_w", "d501_l",
  "d_w", "d_l", "t_w", "t_l", "tb_w", "tb_l", "asp", "gp", "matches"];
const ratio = (w, l) => (w == null || l == null || !(w + l) ? null : w / (w + l));
function withPcts(r) {   // the per-game Win % (rdl._game_pcts), which careers.json leaves out
  for (const g of ["s301", "scr", "dcr", "d501"]) r[`${g}_pct`] = ratio(r[`${g}_w`], r[`${g}_l`]);
  return r;
}
function careerTotal(rows) {   // a number missing in some seasons (older columns) adds up the rest
  const t = {};
  for (const k of SUMS) {
    const vs = rows.map((r) => r[k]).filter((v) => typeof v === "number");
    t[k] = vs.length ? vs.reduce((a, b) => a + b, 0) : null;
  }
  for (const g of ["s", "d", "t"]) t[`${g}_pct`] = ratio(t[`${g}_w`], t[`${g}_l`]);
  t.asp_avg = t.gp ? t.asp / t.gp : null;
  return withPcts(t);
}
function careerTable([name, aka, rows]) {
  const rs = rows.map(([season, code, team, number, ...vals], order) => withPcts({   // rows come oldest first
    ...Object.fromEntries(careerData.cols.map((c, i) => [c, vals[i]])), label: `${season} ${code} - ${team}`, order }));
  const seasons = [...new Set(rows.map((r) => r[0]))];
  const head = el("h2", { className: "cmp-head" },
    `${name} — ${seasons.length} season${seasons.length > 1 ? "s" : ""}, ${seasons[0]}${seasons.length > 1 ? ` to ${seasons[seasons.length - 1]}` : ""}`);
  const x = removeButton(careerPicks, name, name);
  x.onclick = () => { careerPicks.splice(careerPicks.indexOf(name), 1); render(); };
  head.prepend(x);
  return [head, ...(aka.length ? [el("p", { className: "aka" }, `Also listed as ${aka.join("; ")}`)] : []),
    statTable(rs, { id: `career:${name}`, nameHeader: "Season", name: (r) => r.label, total: careerTotal(rs),
      totalLabel: "Career", byName: (a, b) => a.order - b.order })];
}
async function careerView() {
  message("Loading every season…");
  try { await loadCareers(); } catch (e) { return [el("p", { className: "error" }, e.message)]; }
  // Opening Career with no one picked: the player picked on Stats, or the players compared there.
  if (!careerPicks.length) {
    const from = [selectedPlayer()?.p.name, ...picked.players].filter(Boolean);
    for (const n of from) { const c = careerOf(n); if (c && !careerPicks.includes(c[0])) careerPicks.push(c[0]); }
  }
  const cs = careerPicks.map(careerOf).filter(Boolean);
  if (!cs.length) return [el("p", { className: "empty" },
    `Search for a player above to see every season they played, ${careerData.seasons[0]} to ${careerData.seasons[careerData.seasons.length - 1]}. Add more players to compare careers.`)];
  let graph;
  try { graph = await careerGraph(cs); } catch (e) { graph = [el("p", { className: "error" }, e.message)]; }
  return [...graph, ...cs.flatMap(careerTable)];
}

// ---- Career graph: one stat (Graph) over a career (a point per season) or one season (a
// point per newsletter week, season to date as printed). One line per player picked.
const STAT_WL = { s301_pct: "s301", scr_pct: "scr", s_pct: "s", dcr_pct: "dcr", d501_pct: "d501", d_pct: "d", t_pct: "t" };
// A player's rows for one point (a season can have two teams) in one: win % from the summed
// W-L, ASP Avg from the summed points and games; the printed value when that's all there is.
function graphPoint(rs, stat) {
  if (!rs.length) return null;
  const sum = (k) => { const vs = rs.map((r) => r[k]).filter((v) => typeof v === "number"); return vs.length ? vs.reduce((a, b) => a + b, 0) : null; };
  const one = rs.length === 1 && typeof rs[0][stat] === "number" ? rs[0][stat] : null;
  if (stat === "asp_avg") {
    const asp = sum("asp"), gp = sum("gp");
    return gp ? { v: asp / gp, text: (asp / gp).toFixed(3) } : one == null ? null : { v: one, text: one.toFixed(3) };
  }
  const g = STAT_WL[stat], w = sum(`${g}_w`), l = sum(`${g}_l`), v = ratio(w, l);
  if (v != null) return { v, text: `${v.toFixed(3)} (${w}-${l})` };
  return one == null ? null : { v: one, text: one.toFixed(3) };
}
const careerRows = ([, , rows]) => rows.map(([season, , , , ...vals]) =>
  ({ season, ...Object.fromEntries(careerData.cols.map((c, i) => [c, vals[i]])) }));
// A season's newsletters for the graph: its weeks, then one End of season (trny over banq).
function graphFiles(season) {
  const ns = catalog.rdl.filter((n) => n.season === season);
  const final = ns.find((n) => n.final && /trny/i.test(n.file)) || ns.find((n) => n.final);
  return [...ns.filter((n) => n.week != null), ...(final ? [final] : [])];
}
const squash = (s) => s.replace(/\s+/g, " ").trim();
async function careerGraph(cs) {
  const stat = $("graph-stat").value, span = $("graph-span").value;
  const statName = $("graph-stat").selectedOptions[0].textContent;
  // xs: x labels; series: [{name, pts: [{v, text} | null per x], avg: {v, text}}], avg the
  // player's own: the career total, or by week the season to date at the latest week.
  let xs, series;
  if (!span) {
    const played = new Set(cs.flatMap((c) => c[2].map((r) => r[0])));
    xs = careerData.seasons.filter((s) => played.has(s));
    series = cs.map((c) => { const rs = careerRows(c);
      return { name: c[0], pts: xs.map((s) => graphPoint(rs.filter((r) => r.season === s), stat)), avg: graphPoint(rs, stat) }; });
  } else {
    const files = graphFiles(span);
    const weeks = await Promise.all(files.map((n) => fetchNews(n.file)));
    xs = files.map((n) => (n.final ? "End" : `Wk ${n.week}`));
    series = cs.map(([name, aka]) => {
      const names = new Set([name, ...aka].map(squash));
      const pts = weeks.map((w) => graphPoint(Object.values(w.divisions).flat()
        .flatMap((t) => t.players).filter((p) => names.has(squash(p.name))), stat));
      return { name, pts, avg: pts.filter(Boolean).pop() ?? null };
    });
  }
  const title = el("h2", {}, `${statName}, ${span ? `${span} by week (season to date)` : "by season"}`);
  if (!series.some((s) => s.pts.some(Boolean)))
    return [title, el("p", { className: "empty" }, span ? `No one picked played in ${span}.` : "Nothing to graph for this stat.")];
  const extra = series.length > GRAPH_COLORS ? [el("p", { className: "empty" }, `The graph shows the first ${GRAPH_COLORS} players.`)] : [];
  return [title, lineChart(xs, series.slice(0, GRAPH_COLORS), stat === "asp_avg" ? null : 1, span ? "season average" : "career average"), ...extra];
}

// A line chart: one line per series (colors --graph-1..8 in order), gaps where a player has
// no value, crosshair + tooltip listing every player at the x hovered. ymax 1 for win %.
const GRAPH_COLORS = 8;
const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}
function lineChart(xs, series, fixedMax, avgName) {
  // Drawn at the width it'll show at (up to 860), so on a phone the labels stay 11px
  // instead of the whole picture shrinking to fit.
  const W = Math.round(Math.min(860, Math.max(300, out.clientWidth - 18))), H = W < 600 ? 260 : 320;
  const L = 52, R = 20, T = 16, B = 48;
  graphWidth = out.clientWidth;
  const x = (i) => (xs.length === 1 ? (L + W - R) / 2 : L + (i / (xs.length - 1)) * (W - L - R));
  const vmax = Math.max(...series.flatMap((s) => s.pts.filter(Boolean).map((p) => p.v)));
  const step = fixedMax ? 0.2 : vmax > 0 ? niceStep(vmax / 4) : 1;
  const ymax = fixedMax || Math.max(step, Math.ceil(vmax / step) * step);
  const y = (v) => T + (1 - v / ymax) * (H - T - B);
  const root = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Graph of the stat picked" });
  for (let v = 0; v <= ymax + 1e-9; v += step) {
    root.append(svgEl("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    const t = svgEl("text", { class: "axis", x: L - 6, y: y(v) + 4, "text-anchor": "end" });
    t.textContent = v.toFixed(3);   // 0.600, 0.400 like the tables, ASP too
    root.append(t);
  }
  // Every x label, angled 45°; smaller than 11px only when there are too many to fit (a long career).
  const xFont = Math.min(11, xs.length > 1 ? (W - L - R) / (xs.length - 1) / 1.45 : 11);
  xs.forEach((s, i) => {
    const t = svgEl("text", { class: "axis", x: x(i), y: H - B + 14, "text-anchor": "end",
      transform: `rotate(-45 ${x(i)} ${H - B + 14})`, style: `font-size: ${xFont.toFixed(1)}px` });
    t.textContent = s;
    root.append(t);
  });
  series.forEach((s, n) => {   // each player's average first, a dashed line under their points
    if (s.avg) root.append(svgEl("line", { class: `series s${n + 1} avg`, x1: L, x2: W - R, y1: y(s.avg.v), y2: y(s.avg.v) }));
  });
  series.forEach((s, n) => {
    const cls = `series s${n + 1}`;
    let run = [];   // consecutive points; a missing one breaks the line
    const flush = () => { if (run.length > 1) root.append(svgEl("polyline", { class: `${cls} line`, points: run.join(" ") })); run = []; };
    s.pts.forEach((p, i) => (p ? run.push(`${x(i)},${y(p.v)}`) : flush()));
    flush();
    s.pts.forEach((p, i) => p && root.append(svgEl("circle", { class: `${cls} dot`, cx: x(i), cy: y(p.v), r: 4 })));
  });
  const cross = svgEl("line", { class: "cross", y1: T, y2: H - B, visibility: "hidden" });
  const hit = svgEl("rect", { x: L - 10, y: T, width: W - L - R + 20, height: H - T - B, fill: "transparent" });
  root.append(cross, hit);
  // Top row: Collapse (like every table's; collapsed, the graph shrinks to this row), then
  // with 2+ players the legend, which color is whom.
  const top = el("div", { className: "chart-top" });
  top.append(collapseButton("graph"));
  const legend = el("div", { className: "legend" });
  if (series.length > 1) series.forEach((s, n) => { const k = el("span"); k.append(el("i", { className: `key s${n + 1}` }), s.name); legend.append(k); });
  const dash = el("span", { className: "dash-key" });   // "- - -: career average(s)"
  dash.append(el("i", { className: "dash" }), `: ${avgName}${series.length > 1 ? "s" : ""}`);
  legend.append(dash);
  top.append(legend);
  const box = el("div", { className: "chart" });
  const tip = el("div", { className: "tip", hidden: true });
  const plot = el("div", { className: "plot" });
  plot.append(root, tip);
  box.append(top, ...(collapsed.has("graph") ? [] : [plot]));
  // Mouse: hover. Phone: tap a point (or slide sideways along the graph); the box stays up
  // after the finger lifts, until a tap outside the graph (plot.hideTip).
  const showTip = (ev) => {
    const r = root.getBoundingClientRect(), scale = W / r.width;
    const i = Math.max(0, Math.min(xs.length - 1, Math.round((((ev.clientX - r.left) * scale - L) / (W - L - R)) * (xs.length - 1))));
    const cx = x(i);
    cross.setAttribute("x1", cx); cross.setAttribute("x2", cx);
    cross.setAttribute("visibility", "visible");
    tip.replaceChildren(el("strong", {}, xs[i]), ...series.map((s, n) => {
      const row = el("span", { className: "tip-row" });
      row.append(el("i", { className: `key s${n + 1}` }), `${series.length > 1 ? `${s.name}: ` : ""}${s.pts[i]?.text ?? "—"}${s.avg ? ` (avg ${s.avg.v.toFixed(3)})` : ""}`);
      return row;
    }));
    tip.hidden = false;
    const left = cx / scale + 10, flip = left + tip.offsetWidth > r.width;
    tip.style.left = `${Math.max(0, Math.min(r.width - tip.offsetWidth, flip ? cx / scale - tip.offsetWidth - 10 : left))}px`;   // kept inside on a phone
    tip.style.top = `${T / scale}px`;
  };
  hit.addEventListener("pointermove", showTip);
  hit.addEventListener("pointerdown", showTip);
  plot.hideTip = () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); };
  hit.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") plot.hideTip(); });
  return box;
}
function searchCareers(q) {   // any part of a name, or a name they used to be listed under
  const ws = words(q);
  if (!ws.length || !careerData) return [];
  return careerData.players.filter(([n, aka]) => [n, ...aka].some((x) => ws.every((w) => x.toLowerCase().includes(w))))
    .slice(0, 30);
}
function renderCareerSearch() {
  const ul = $("career-results"), q = $("career-search").value;
  const hits = searchCareers(q);
  ul.replaceChildren(...hits.map(([n, aka, rows]) => {
    const seasons = new Set(rows.map((r) => r[0])).size;
    const b = el("button", { type: "button" }, `${n} (${rows[0][0]}${seasons > 1 ? ` to ${rows[rows.length - 1][0]}` : ""}, ${seasons} season${seasons > 1 ? "s" : ""})`);
    b.onmousedown = (e) => { e.preventDefault(); pickCareer(n); };
    const li = el("li", { className: "hit" });
    li.append(b);
    return li;
  }));
  if (!hits.length && q.trim()) ul.append(el("li", { className: "none" }, careerData ? "No players found" : "Loading…"));
  ul.hidden = !ul.children.length;
}
function pickCareer(name) {
  $("career-search").value = "";
  $("career-results").hidden = true;
  $("career-search").blur();
  collapsed.clear();
  if (!careerPicks.includes(name)) careerPicks.push(name);
  render();
}

// ---- RDL search: players and teams, any part of a name, either order ---------
// Each hit is {label, pick, list, key}. Picking jumps there; its + adds it to the comparison
// (list, key). Either empties the box.
const words = (q) => q.toLowerCase().split(/[\s,]+/).filter(Boolean);
function searchPlayers(q) {
  const ws = words(q);
  if (!ws.length || !news) return [];
  return allTeams().flatMap((t) => t.players.map((p) => ({ t, p })))
    .filter(({ p }) => ws.every((w) => p.name.toLowerCase().includes(w)))
    .sort((a, b) => a.p.name.localeCompare(b.p.name))
    .slice(0, 30)
    .map(({ t, p }) => ({ label: playerLabel(t, p), pick: () => pickPlayer(t, p), list: picked.players, key: p.name }));
}
function searchTeams(q) {   // matches the ID or the name: "f7", "nein", "dart"
  const ws = words(q);
  if (!ws.length || !news) return [];
  return allTeams().map((t) => ({ label: `${t.code} - ${t.name}`, pick: () => pickTeam(t), list: picked.teams, key: t.code }))
    .filter((h) => ws.every((w) => h.label.toLowerCase().includes(w)))
    .slice(0, 30);
}
// Teams first (there are only a few dozen), then players; Enter picks the first hit.
const searchHits = (q) => [...searchTeams(q), ...searchPlayers(q)];
function renderSearch() {
  const q = $("search").value, teams = searchTeams(q), players = searchPlayers(q), ul = $("search-results");
  const item = (h) => {
    const add = addButton(h.list, h.key, h.label);
    add.onclick = null;
    add.onmousedown = (e) => { e.preventDefault(); toggle(h.list, h.key); pickSearch(); render(); };   // before the input's blur
    const b = el("button", { type: "button" }, h.label);
    b.onmousedown = (e) => { e.preventDefault(); h.pick(); };
    const li = el("li", { className: "hit" });
    li.append(add, b);
    return li;
  };
  ul.replaceChildren();
  for (const [title, hits] of [["Teams", teams], ["Players", players]])
    if (hits.length) ul.append(el("li", { className: "group" }, title), ...hits.map(item));
  if (!ul.children.length && q.trim()) ul.append(el("li", { className: "none" }, "No players or teams found"));
  ul.hidden = !ul.children.length;
}
function closeSearch() {
  $("search").value = "";
  $("search-results").hidden = true;
}
function pickSearch() {   // empty the box and drop focus, so a phone's keyboard closes
  closeSearch();
  $("search").blur();
}
function pickPlayer(t, p) {
  pickSearch();
  showPlayer(t, p);
}
function pickTeam(t) {
  collapsed.clear();
  pickSearch();
  $("division").value = t.code[0];
  resetViewSorts();
  fillTeams();
  $("team").value = t.code;
  $("player").value = "none";   // just the team, even when one of its players was showing
  fillPlayers();
}
// Back to the default view: the saved division and team, the search box empty.
function resetView() {
  collapsed.clear();
  closeSearch();
  $("division").value = homeDivision();
  resetViewSorts();
  $("opponent").value = $("resweek").value = "";
  $("team").value = "";
  fillTeams();
  $("team").value = homeTeam();
  $("player").value = "none";
  fillPlayers();
}
function showPlayer(t, p) {
  collapsed.clear();
  $("division").value = t.code[0];
  fillTeams();
  $("team").value = t.code;
  fillPlayers();
  $("player").value = playerKey(t, p);
  render();
}

// ---- wiring --------------------------------------------------------------
// Page (next to Week): Standings is the stats tables; the others are newsletter pages.
// A control shows only on the pages in its data-pages.
const PAGES = { standings: () => renderStandings(), predictions: () => show(predictionsView()),
  trophy: () => show(trophyPage()), perfect: () => show(perfectView()), leaders: () => show(leadersView()), hot: () => show(hotView()),
  schedule: async () => { const parts = await scheduleView(); if ($("page").value === "schedule") show(parts); },
  results: async () => { const parts = await resultsPage(); if ($("page").value === "results") show(parts); },
  career: async () => { const parts = await careerView(); if ($("page").value === "career") show(parts); } };
const show = (parts) => out.replaceChildren(...parts);
// On a phone a long team or player name wraps: its first line stays on the left and every
// line after it goes on the right, and the name's box is as wide as its widest line, so the
// lines line up with each other (not with the cell's edge). CSS can't do either (it only
// moves the last line, and a wrapped box fills its cell), so this finds where each line
// breaks (each word's top), measures the lines and splits the name into them: .first and
// .rest (style.css). In three passes (write, read, write) so the page is laid out once, not
// once per name.
const PHONE = matchMedia("(max-width: 640px)");
function alignNames() {
  const spans = [...$("out").querySelectorAll(".namebox > span")];
  for (const s of spans) {
    const text = s.dataset.name ?? (s.dataset.name = s.textContent);
    const words = text.split(" ");
    s.style.width = "";
    if (PHONE.matches && words.length > 1)   // one span per word, the spaces between them
      s.replaceChildren(...words.flatMap((w, i) => (i ? [" ", el("span", {}, w)] : [el("span", {}, w)])));
    else s.textContent = text;
  }
  const layouts = spans.map((s) => {   // [{words, width}, ...] per line
    const lines = [];
    for (const w of s.children) {
      const line = lines[lines.length - 1];
      if (line && Math.abs(w.offsetTop - line.top) <= 2) {
        line.words.push(w.textContent);
        line.width = w.offsetLeft + w.offsetWidth - line.left;
      } else lines.push({ top: w.offsetTop, left: w.offsetLeft, width: w.offsetWidth, words: [w.textContent] });
    }
    return lines;
  });
  spans.forEach((s, i) => {
    const lines = layouts[i];
    if (lines.length < 2) { s.textContent = s.dataset.name; return; }
    s.replaceChildren(...lines.map((l, j) => el("span", { className: j ? "rest" : "first" }, l.words.join(" "))));
    s.style.width = `${Math.ceil(Math.max(...lines.map((l) => l.width)))}px`;
  });
}
// The title row and controls box stop at 860px (style.css), but on Stats, when the Show boxes
// make the tables wider than that, they widen to the widest table so the box's border (and the ?)
// line up with them.
function fitControls() {
  const widest = ["standings", "career"].includes($("page").value)
    ? Math.max(0, ...[...$("out").querySelectorAll("table.stats")].map((t) => t.offsetWidth)) : 0;
  for (const e of [document.querySelector("header"), $("rdl-controls")])
    e.style.maxWidth = widest > 860 ? `${widest}px` : "";
}
// Again whenever the tables change (any view, sort, collapse) or the phone turns.
let aligning = 0;
const alignSoon = () => { cancelAnimationFrame(aligning); aligning = requestAnimationFrame(() => {
  namesSeen.disconnect(); alignNames(); fitControls(); namesSeen.observe($("out"), { childList: true, subtree: true }); }); };
const namesSeen = new MutationObserver(alignSoon);
namesSeen.observe($("out"), { childList: true, subtree: true });
PHONE.addEventListener("change", alignSoon);
addEventListener("resize", alignSoon);
// A tap anywhere but a graph closes the graph's value box (a phone has no mouse leaving it).
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".plot")) document.querySelectorAll(".plot").forEach((p) => p.hideTip?.());
});
// The Career graph is drawn for the width it shows at: redraw it when that changes (a phone turned).
let graphWidth = 0, redrawing = 0;
addEventListener("resize", () => { clearTimeout(redrawing); redrawing = setTimeout(() => {
  if ($("page").value === "career" && document.querySelector(".chart") && Math.abs(out.clientWidth - graphWidth) > 40) render();
}, 200); });

function render() {
  const page = $("page").value;
  document.querySelectorAll("[data-pages]").forEach((e) => (e.hidden = !e.dataset.pages.split(" ").includes(page)));
  // Match Results always has a Division (no "All"): it starts on yours
  const onResults = page === "results";
  const allDivs = $("division").options[0];
  if (allDivs) allDivs.hidden = allDivs.disabled = onResults;
  if (news && onResults && !$("division").value && $("division").options.length > 1) {
    $("division").value = homeDivision();
    if ($("division").value) return fillTeams();   // renders again, now with a division
  }
  if (news) PAGES[page]();
}

$("newsletter").onchange = () => { saveView(); loadNewsletter(); };
$("season").onchange = () => { fillWeeks(); saveView(); loadNewsletter(); };
// Picking from the dropdowns replaces a searched-for player, so the box empties.
$("division").onchange = () => { collapsed.clear(); closeSearch(); resetViewSorts(); fillTeams(); saveView(); };
$("team").onchange = () => { $("opponent").value = $("resweek").value = ""; collapsed.clear(); saveView(); closeSearch(); fillPlayers(); };
$("player").onchange = () => { collapsed.clear(); closeSearch(); render(); };
// One or the other: picking an Opponent puts Match Week back on All, and the other way round.
$("opponent").onchange = () => { if ($("opponent").value) $("resweek").value = ""; render(); };
$("resweek").onchange = () => { if ($("resweek").value) $("opponent").value = ""; render(); };
// Touch screens: every dropdown opens our own list instead of the phone's, which wraps long
// team names. The <select> stays the source of truth; the list sets its value and fires "change".
function pickList(select) {
  const close = () => { sheet.remove(); document.removeEventListener("keydown", esc); };
  const esc = (e) => { if (e.key === "Escape") close(); };
  const sheet = el("div", { className: "picksheet", onclick: (e) => { if (e.target === sheet) close(); } });
  const list = el("div", { className: "picklist" });
  for (const o of select.options) {
    if (o.hidden || o.disabled) continue;
    list.append(el("button", { type: "button", className: o.value === select.value ? "on" : "", onclick: () => {
      close();
      if (select.value !== o.value) { select.value = o.value; select.dispatchEvent(new Event("change")); }
    } }, o.textContent));
  }
  sheet.append(list);
  document.body.append(sheet);
  document.addEventListener("keydown", esc);
  const on = list.querySelector(".on");   // only a long list needs the pick scrolled into view
  if (on && list.scrollHeight > list.clientHeight) list.scrollTop = on.offsetTop - list.clientHeight / 2;
}
for (const select of document.querySelectorAll("select")) {
  const wrap = el("span", { className: "pickwrap" });
  const open = el("button", { type: "button", className: "pickopen", ariaLabel: "Choose", onclick: () => { if (!select.disabled) pickList(select); } });
  select.before(wrap);
  wrap.append(select, open);
}
$("trophy").onchange = $("board").onchange = $("schedweek").onchange = render;
$("graph-stat").onchange = $("graph-span").onchange = render;
$("page").onchange = () => { closeSearch(); render(); };
$("view-reset").onclick = clearPicked;
// The ? (top right) opens Help as a popup.
$("cmp-help-toggle").onclick = () => $("cmp-help").showModal();
// The footer's License link (public site) opens the license in a popup, like Help, instead
// of leaving the page with no way back (LICENSE.txt is still the link for no-JS / new tab).
async function openLicense(e) {
  const a = e.target.closest('a[href="LICENSE.txt"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  const box = document.getElementById("license-text");
  if (!box.childElementCount) {
    try {
      const text = await (await fetch("LICENSE.txt")).text();
      // The file's lines are wrapped: one paragraph per blank-line-separated block.
      box.replaceChildren(...text.trim().split(/\n\s*\n/).map((para) =>
        Object.assign(document.createElement("p"), { textContent: para.replace(/\n/g, " ") })));
    } catch { location.href = a.href; return; }
  }
  document.getElementById("license").showModal();
}
document.addEventListener("click", openLicense);
// Every popup (Help, License): ×, Esc or a tap outside it closes it.
document.querySelectorAll("dialog.popup").forEach((d) => {
  d.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => d.close()));
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
});
$("search").oninput = $("search").onfocus = renderSearch;
$("search").onkeydown = (e) => {
  if (e.key === "Escape") closeSearch();
  if (e.key === "Enter") searchHits(e.target.value)[0]?.pick();
};
$("search").onblur = () => { $("search-results").hidden = true; };
$("career-search").oninput = $("career-search").onfocus = () => { loadCareers().then(renderCareerSearch, () => {}); renderCareerSearch(); };
$("career-search").onkeydown = (e) => {
  if (e.key === "Escape") { e.target.value = ""; $("career-results").hidden = true; }
  if (e.key === "Enter") { const hit = searchCareers(e.target.value)[0]; if (hit) pickCareer(hit[0]); }
};
$("career-search").onblur = () => { $("career-results").hidden = true; };
$("career-clear").onclick = () => { careerPicks.length = 0; collapsed.clear(); render(); };
// The Show checkboxes are remembered in this browser, so the next visit opens with the same columns.
const groupBoxes = document.querySelectorAll(".groups input");
if (Array.isArray(saved.groups)) groupBoxes.forEach((c) => (c.checked = saved.groups.includes(c.value)));
groupBoxes.forEach((c) => (c.onchange = () => {
  saved.groups = [...groupBoxes].filter((b) => b.checked).map((b) => b.value);
  try { localStorage.setItem(SAVED, JSON.stringify(saved)); } catch {}
  render();
}));

(async () => {
  try { catalog = await getJSON("/api/catalog"); }
  catch (e) { return message(e.message, "error"); }
  const seasons = [...new Set(catalog.rdl.map(seasonOf))].reverse();   // newest season on top
  fill($("season"), seasons.map((x) => [x, x]));
  // The Career graph's Over: the career, or any season with weekly newsletters (newest first).
  const weekly = [...new Set(catalog.rdl.filter((n) => n.week != null).map(seasonOf))].reverse();
  fill($("graph-span"), [["", "Career (by season)"], ...weekly.map((s) => [s, `${s} (by week)`])]);
  // Start on the saved week, or the latest when there's a newer one (or nothing saved).
  const latest = catalog.rdl[catalog.rdl.length - 1];
  const start = (saved.latest === latest?.file && catalog.rdl.find((n) => n.file === saved.week)) || latest;
  $("season").value = start ? seasonOf(start) : "";
  fillWeeks();
  if (start) $("newsletter").value = start.file;
  loadNewsletter();
})();
